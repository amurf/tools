import type { WorkerErrorEventLike, WorkerLike, WorkerMessageEventLike } from '@suite/core';
import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { createImageCodecRunner, ImageCompressError } from './codec-runner.ts';
import CompressWorkbench from './CompressWorkbench.vue';

type CombinedListener = (event: WorkerMessageEventLike & WorkerErrorEventLike) => void;

class MockCodecWorker implements WorkerLike {
  private readonly msgListeners = new Set<CombinedListener>();
  private readonly errListeners = new Set<CombinedListener>();
  terminated = false;
  private readonly onPost?: (worker: MockCodecWorker) => void;

  constructor(onPost?: (worker: MockCodecWorker) => void) {
    this.onPost = onPost;
  }

  addEventListener(type: 'message', listener: (event: WorkerMessageEventLike) => void): void;
  addEventListener(type: 'error', listener: (event: WorkerErrorEventLike) => void): void;
  addEventListener(type: 'message' | 'error', listener: CombinedListener): void {
    if (type === 'message') this.msgListeners.add(listener);
    else this.errListeners.add(listener);
  }

  removeEventListener(type: 'message', listener: (event: WorkerMessageEventLike) => void): void;
  removeEventListener(type: 'error', listener: (event: WorkerErrorEventLike) => void): void;
  removeEventListener(type: 'message' | 'error', listener: CombinedListener): void {
    if (type === 'message') this.msgListeners.delete(listener);
    else this.errListeners.delete(listener);
  }

  postMessage(): void {
    this.onPost?.(this);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: unknown): void {
    for (const fn of this.msgListeners) fn({ data });
  }
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('createImageCodecRunner error classification', () => {
  it('classifies WORKER_BUSY and online runtime encoder errors as ENCODE_FAILED, never WASM_UNAVAILABLE', async () => {
    // 1. WORKER_BUSY when a second encode is attempted while first is still running
    const busyRunner = createImageCodecRunner({
      createWorker: () => new MockCodecWorker(),
    });
    const rgba = new Uint8ClampedArray(4 * 4 * 4).fill(200);
    const first = busyRunner.encode({
      rgba,
      width: 4,
      height: 4,
      format: 'jpeg',
      quality: 80,
    });
    await expect(
      busyRunner.encode({
        rgba,
        width: 4,
        height: 4,
        format: 'jpeg',
        quality: 80,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof ImageCompressError && err.code === 'ENCODE_FAILED',
    );
    busyRunner.cancel();
    await expect(first).rejects.toSatisfy(
      (err: unknown) => err instanceof ImageCompressError && err.code === 'CANCELLED',
    );
    busyRunner.dispose();

    // 2. Runtime encoder failure while online is ENCODE_FAILED (not WASM_UNAVAILABLE)
    const runtimeErrRunner = createImageCodecRunner({
      createWorker: () =>
        new MockCodecWorker((w) => {
          queueMicrotask(() => {
            w.emitMessage({ type: 'error', message: 'MozJPEG encoder returned empty output.' });
          });
        }),
    });
    await expect(
      runtimeErrRunner.encode({
        rgba,
        width: 4,
        height: 4,
        format: 'jpeg',
        quality: 80,
        allowNativeFallback: false,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof ImageCompressError && err.code === 'ENCODE_FAILED',
    );
    runtimeErrRunner.dispose();

    // 3. WASM fetch/load failure maps to WASM_UNAVAILABLE
    const wasmErrRunner = createImageCodecRunner({
      createWorker: () =>
        new MockCodecWorker((w) => {
          queueMicrotask(() => {
            w.emitMessage({
              type: 'error',
              message: 'Failed to fetch dynamically imported module webp_enc.wasm',
            });
          });
        }),
    });
    await expect(
      wasmErrRunner.encode({
        rgba,
        width: 4,
        height: 4,
        format: 'webp',
        quality: 80,
        allowNativeFallback: false,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof ImageCompressError && err.code === 'WASM_UNAVAILABLE',
    );
    wasmErrRunner.dispose();
  });
});

vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn(),
}));

describe('CompressWorkbench batch resilience and preset concurrency', () => {
  it('broadens accept, isolates per-item decode errors so remaining images succeed, and avoids WORKER_BUSY on rapid preset switches', async () => {
    const user = userEvent.setup();
    let urlSeq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:compress-${++urlSeq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    // First image fails decode; second image succeeds
    let imgAttempt = 0;
    class PartialMockImage extends EventTarget {
      naturalWidth = 100;
      naturalHeight = 100;
      set src(_val: string) {
        imgAttempt += 1;
        const failThis = imgAttempt === 1;
        queueMicrotask(() => {
          this.dispatchEvent(new Event(failThis ? 'error' : 'load'));
        });
      }
    }
    vi.stubGlobal('Image', PartialMockImage);

    const origGetContext = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'getContext',
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value() {
        return {
          clearRect: vi.fn(),
          drawImage: vi.fn(),
          save: vi.fn(),
          restore: vi.fn(),
          beginPath: vi.fn(),
          rect: vi.fn(),
          clip: vi.fn(),
          moveTo: vi.fn(),
          lineTo: vi.fn(),
          stroke: vi.fn(),
          fillRect: vi.fn(),
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4).fill(120),
          }),
        };
      },
    });

    let activeWorkers = 0;
    let maxConcurrentWorkers = 0;
    class StubCompressWorker {
      private listeners = new Map<string, Set<(e: { data: unknown }) => void>>();
      addEventListener(type: string, fn: (e: { data: unknown }) => void) {
        const set = this.listeners.get(type) ?? new Set();
        set.add(fn);
        this.listeners.set(type, set);
      }
      removeEventListener(type: string, fn: (e: { data: unknown }) => void) {
        this.listeners.get(type)?.delete(fn);
      }
      postMessage() {
        activeWorkers += 1;
        maxConcurrentWorkers = Math.max(maxConcurrentWorkers, activeWorkers);
        setTimeout(() => {
          activeWorkers = Math.max(0, activeWorkers - 1);
          for (const fn of this.listeners.get('message') ?? []) {
            fn({ data: { type: 'result', data: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) } });
          }
        }, 15);
      }
      terminate() {
        activeWorkers = Math.max(0, activeWorkers - 1);
      }
    }
    vi.stubGlobal('Worker', StubCompressWorker);

    try {
      render(CompressWorkbench);

      const input = screen.getByLabelText('Choose images');
      expect(input.getAttribute('accept')).toBe('.jpg,.jpeg,.png,.webp,image/*');

      const badFile = new File([new Uint8Array([0, 0])], 'corrupt.jpg', { type: 'image/jpeg' });
      const goodFile = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], 'good.jpg', {
        type: 'image/jpeg',
      });
      await user.upload(input, [badFile, goodFile]);

      // Good image succeeds even though badFile failed decode!
      await waitFor(() => {
        expect(screen.getByText(/8 B → 4 B/)).toBeTruthy();
      });

      // Rapidly toggle quality presets — should never exceed 1 concurrent worker or flag offline unavailable
      await user.click(screen.getByRole('radio', { name: 'Small' }));
      await user.click(screen.getByRole('radio', { name: 'High' }));
      await user.click(screen.getByRole('radio', { name: 'Balanced' }));

      await new Promise((r) => setTimeout(r, 260));
      expect(maxConcurrentWorkers).toBeLessThanOrEqual(1);
      expect(screen.queryByText(/Offline unavailable codecs/i)).toBeNull();
    } finally {
      if (origGetContext) {
        Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
      }
      vi.unstubAllGlobals();
    }
  });
});
