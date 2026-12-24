import type { WorkerErrorEventLike, WorkerLike, WorkerMessageEventLike } from '@suite/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  ImageEngineError,
  clampCanvasDimensions,
  computeAspectFitDimensions,
  createImageCodecRunner,
  hasWebpSignature,
  imageFormatToExtension,
  imageFormatToMime,
  releaseCanvas,
} from './index.ts';

class MockCodecWorker implements WorkerLike {
  terminated = false;
  lastPostedData: unknown = null;
  lastTransfer: Transferable[] | undefined;
  private readonly listeners = new Map<string, Set<(...args: never[]) => void>>([
    ['message', new Set()],
    ['error', new Set()],
  ]);
  private readonly onPost: (worker: MockCodecWorker, data: unknown) => void;

  constructor(onPost: (worker: MockCodecWorker, data: unknown) => void) {
    this.onPost = onPost;
  }

  postMessage(message: unknown, transfer?: Transferable[]): void {
    this.lastPostedData = message;
    this.lastTransfer = transfer;
    this.onPost(this, message);
  }

  terminate(): void {
    this.terminated = true;
  }

  addEventListener(
    type: 'message' | 'error',
    listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
  ): void {
    this.listeners.get(type)?.add(listener);
  }

  removeEventListener(
    type: 'message' | 'error',
    listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
  ): void {
    this.listeners.get(type)?.delete(listener);
  }

  emitMessage(data: unknown): void {
    const handlers = this.listeners.get('message');
    if (!handlers) return;
    for (const listener of handlers) {
      Reflect.apply(listener, this, [{ data }]);
    }
  }

  emitError(message: string): void {
    const handlers = this.listeners.get('error');
    if (!handlers) return;
    for (const listener of handlers) {
      Reflect.apply(listener, this, [{ message }]);
    }
  }
}

const VALID_WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const PNG_HEADER_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe('engine-image canvas clamping & format utilities', () => {
  it('clamps oversized mobile dimensions to 4096px max edge and <= 16 MP while preserving aspect ratio', () => {
    const desktop = clampCanvasDimensions(6000, 4000, { isMobile: false, isIosSafari: false });
    expect(desktop).toEqual({ width: 6000, height: 4000, scale: 1, wasClamped: false });

    const mobileWide = clampCanvasDimensions(8000, 4000, { isMobile: true, isIosSafari: true });
    expect(mobileWide.width).toBe(4096);
    expect(mobileWide.height).toBe(2048);
    expect(mobileWide.wasClamped).toBe(true);
    expect(mobileWide.width * mobileWide.height).toBeLessThanOrEqual(16_777_216);

    // Explicitly check pixel-area cap independently of edge cap
    const iosSquare = clampCanvasDimensions(5000, 5000, {
      isMobile: false,
      isIosSafari: true,
      maxEdgePx: null,
    });
    expect(iosSquare.wasClamped).toBe(true);
    expect(iosSquare.width * iosSquare.height).toBeLessThanOrEqual(16_777_216);
    expect(iosSquare.width).toBe(iosSquare.height);
  });

  it('computes aspect-fit dimensions without upscaling and validates WebP signatures', () => {
    expect(computeAspectFitDimensions(1200, 800, 600, 600)).toEqual({ width: 600, height: 400 });
    expect(computeAspectFitDimensions(300, 200, 1000, 1000)).toEqual({ width: 300, height: 200 });

    expect(hasWebpSignature(VALID_WEBP_BYTES)).toBe(true);
    expect(hasWebpSignature(PNG_HEADER_BYTES)).toBe(false);
    expect(hasWebpSignature(new Uint8Array(4))).toBe(false);

    expect(imageFormatToMime('jpeg')).toBe('image/jpeg');
    expect(imageFormatToMime('png')).toBe('image/png');
    expect(imageFormatToMime('webp')).toBe('image/webp');
    expect(imageFormatToExtension('jpeg')).toBe('jpg');
    expect(imageFormatToExtension('png')).toBe('png');
    expect(imageFormatToExtension('webp')).toBe('webp');

    const canvas = document.createElement('canvas');
    canvas.width = 100;
    canvas.height = 50;
    releaseCanvas(canvas);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });
});

describe('engine-image ephemeral codec worker adapter', () => {
  it('encodes via ephemeral worker, verifies WebP RIFF signature, and terminates worker immediately', async () => {
    const workers: MockCodecWorker[] = [];
    const runner = createImageCodecRunner({
      createWorker: () => {
        const worker = new MockCodecWorker((w) => {
          queueMicrotask(() => {
            w.emitMessage({ type: 'result', data: VALID_WEBP_BYTES });
          });
        });
        workers.push(worker);
        return worker;
      },
    });

    const rgba = new Uint8ClampedArray(4 * 4);
    const result = await runner.encode({
      rgba,
      width: 2,
      height: 2,
      format: 'webp',
      quality: 80,
    });

    expect(result.mime).toBe('image/webp');
    expect(result.usedNativeFallback).toBe(false);
    expect(result.bytes).toEqual(VALID_WEBP_BYTES);
    expect(workers[0]?.terminated).toBe(true);
    expect(workers[0]?.lastTransfer).toHaveLength(1);
    // Caller's original RGBA buffer was copied before transfer, so it stays intact
    expect(rgba.byteLength).toBe(16);
  });

  it('rejects non-WebP output bytes for webp format and terminates worker', async () => {
    const workers: MockCodecWorker[] = [];
    const runner = createImageCodecRunner({
      createWorker: () => {
        const worker = new MockCodecWorker((w) => {
          queueMicrotask(() => {
            w.emitMessage({ type: 'result', data: PNG_HEADER_BYTES });
          });
        });
        workers.push(worker);
        return worker;
      },
    });

    await expect(
      runner.encode({
        rgba: new Uint8ClampedArray(16),
        width: 2,
        height: 2,
        format: 'webp',
        quality: 80,
      }),
    ).rejects.toMatchObject({
      name: 'ImageEngineError',
      code: 'ENCODE_FAILED',
    });
    expect(workers[0]?.terminated).toBe(true);
  });

  it('terminates worker and maps cancellation and worker failures to typed ImageEngineError codes', async () => {
    const workers: MockCodecWorker[] = [];
    const cancelRunner = createImageCodecRunner({
      createWorker: () => {
        const worker = new MockCodecWorker(() => {
          // Never resolves so cancel() interrupts it
        });
        workers.push(worker);
        return worker;
      },
    });

    const pending = cancelRunner.encode({
      rgba: new Uint8ClampedArray(16),
      width: 2,
      height: 2,
      format: 'jpeg',
      quality: 78,
    });
    cancelRunner.cancel();

    await expect(pending).rejects.toBeInstanceOf(ImageEngineError);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(workers[0]?.terminated).toBe(true);

    const failingRunner = createImageCodecRunner({
      createWorker: () =>
        new MockCodecWorker((worker) => {
          queueMicrotask(() => {
            worker.emitError('WASM fetch failed offline');
          });
        }),
    });

    await expect(
      failingRunner.encode({
        rgba: new Uint8ClampedArray(16),
        width: 2,
        height: 2,
        format: 'webp',
        quality: 78,
        allowNativeFallback: true,
      }),
    ).rejects.toMatchObject({ code: 'WASM_UNAVAILABLE' });
  });
});
