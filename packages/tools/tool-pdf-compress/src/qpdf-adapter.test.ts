import { describe, expect, it } from 'vite-plus/test';
import type { WorkerErrorEventLike, WorkerLike, WorkerMessageEventLike } from '@suite/core';
import { createQpdfCompactorRunner } from './qpdf-adapter.ts';

function createMockWorker(behavior: 'succeed' | 'wasm-unavailable' | 'encrypted' | 'hang'): {
  readonly worker: WorkerLike;
  readonly getTerminated: () => boolean;
} {
  let terminated = false;
  const listeners = new Map<string, Set<(...args: never[]) => void>>([
    ['message', new Set()],
    ['error', new Set()],
  ]);

  const worker: WorkerLike = {
    postMessage() {
      queueMicrotask(() => {
        if (terminated) return;
        const handlers = listeners.get('message');
        if (!handlers) return;
        for (const listener of handlers) {
          if (behavior === 'succeed') {
            const out = new TextEncoder().encode('%PDF-1.5\n%%EOF\n');
            Reflect.apply(listener, worker, [{ data: { type: 'result', data: out } }]);
          } else if (behavior === 'wasm-unavailable') {
            Reflect.apply(listener, worker, [
              { data: { type: 'error', message: 'WASM_UNAVAILABLE: Failed to fetch qpdf.wasm' } },
            ]);
          } else if (behavior === 'encrypted') {
            Reflect.apply(listener, worker, [
              { data: { type: 'error', message: 'ENCRYPTED_PDF: Password required' } },
            ]);
          }
        }
      });
    },
    terminate() {
      terminated = true;
    },
    addEventListener(
      type: 'message' | 'error',
      listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
    ) {
      listeners.get(type)?.add(listener);
    },
    removeEventListener(
      type: 'message' | 'error',
      listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
    ) {
      listeners.get(type)?.delete(listener);
    },
  };

  return {
    worker,
    getTerminated: () => terminated,
  };
}

describe('qpdf-adapter ephemeral worker lifecycle', () => {
  it('compacts PDF bytes and terminates the worker immediately on completion', async () => {
    const mocks: ReturnType<typeof createMockWorker>[] = [];
    const runner = createQpdfCompactorRunner({
      createWorker: () => {
        const mock = createMockWorker('succeed');
        mocks.push(mock);
        return mock.worker;
      },
    });

    const input = new TextEncoder().encode('%PDF-1.4\n%%EOF\n');
    const output = await runner.compact(input);

    expect(new TextDecoder().decode(output)).toContain('%PDF-1.5');
    expect(mocks).toHaveLength(1);
    expect(mocks[0]?.getTerminated()).toBe(true);
  });

  it('terminates the worker immediately on cancel and throws CANCELLED', async () => {
    const mocks: ReturnType<typeof createMockWorker>[] = [];
    const runner = createQpdfCompactorRunner({
      createWorker: () => {
        const mock = createMockWorker('hang');
        mocks.push(mock);
        return mock.worker;
      },
    });

    const pending = runner.compact(new Uint8Array([1, 2, 3]));
    runner.cancel();

    await expect(pending).rejects.toMatchObject({
      name: 'PdfCompressError',
      code: 'CANCELLED',
    });
    expect(mocks[0]?.getTerminated()).toBe(true);
  });

  it('terminates the worker immediately when AbortSignal aborts or runner disposes', async () => {
    const mocks: ReturnType<typeof createMockWorker>[] = [];
    const runner = createQpdfCompactorRunner({
      createWorker: () => {
        const mock = createMockWorker('hang');
        mocks.push(mock);
        return mock.worker;
      },
    });

    const abortController = new AbortController();
    const pending = runner.compact(new Uint8Array([1, 2, 3]), { signal: abortController.signal });
    abortController.abort();

    await expect(pending).rejects.toMatchObject({
      name: 'PdfCompressError',
      code: 'CANCELLED',
    });
    expect(mocks[0]?.getTerminated()).toBe(true);

    const disposeRunner = createQpdfCompactorRunner({
      createWorker: () => {
        const mock = createMockWorker('hang');
        mocks.push(mock);
        return mock.worker;
      },
    });
    const pendingDispose = disposeRunner.compact(new Uint8Array([4, 5, 6]));
    disposeRunner.dispose();
    await expect(pendingDispose).rejects.toMatchObject({
      name: 'PdfCompressError',
      code: 'CANCELLED',
    });
    expect(mocks[1]?.getTerminated()).toBe(true);
  });

  it('maps uncached WASM fetch and encrypted PDF worker failures to typed codes and terminates the worker', async () => {
    const mocks: ReturnType<typeof createMockWorker>[] = [];
    const wasmRunner = createQpdfCompactorRunner({
      createWorker: () => {
        const mock = createMockWorker('wasm-unavailable');
        mocks.push(mock);
        return mock.worker;
      },
    });

    await expect(wasmRunner.compact(new Uint8Array([37, 80, 68, 70]))).rejects.toMatchObject({
      name: 'PdfCompressError',
      code: 'WASM_UNAVAILABLE',
    });
    expect(mocks[0]?.getTerminated()).toBe(true);

    const encRunner = createQpdfCompactorRunner({
      createWorker: () => {
        const mock = createMockWorker('encrypted');
        mocks.push(mock);
        return mock.worker;
      },
    });

    await expect(encRunner.compact(new Uint8Array([37, 80, 68, 70]))).rejects.toMatchObject({
      name: 'PdfCompressError',
      code: 'ENCRYPTED_PDF',
    });
    expect(mocks[1]?.getTerminated()).toBe(true);
  });
});
