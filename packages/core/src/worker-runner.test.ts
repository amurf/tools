import { describe, expect, it, vi } from 'vite-plus/test';
import {
  WorkerCodedError,
  WorkerRunnerError,
  bindEphemeralWorkerHandler,
  createEphemeralWorkerRunner,
  type WorkerErrorEventLike,
  type WorkerLike,
  type WorkerMessageEventLike,
  type WorkerScopeLike,
} from './worker-runner.ts';

class FakeWorker implements WorkerLike {
  terminated = false;
  posted: unknown[] = [];
  private listeners = new Map<string, Set<(...args: never[]) => void>>([
    ['message', new Set()],
    ['error', new Set()],
  ]);

  postMessage(message: unknown): void {
    this.posted.push(message);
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

function parseNumber(raw: unknown): number {
  if (typeof raw !== 'number') {
    throw new Error('Expected number');
  }
  return raw;
}

function parseString(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('Expected string');
  }
  return raw;
}

describe('createEphemeralWorkerRunner', () => {
  it('runs a single job, relays progress, resolves result, and terminates the worker immediately', async () => {
    const workers: FakeWorker[] = [];
    const runner = createEphemeralWorkerRunner<string, number>(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    }, parseNumber);

    const progress = vi.fn();
    const promise = runner.run('encode', { onProgress: progress });
    expect(runner.isRunning()).toBe(true);
    expect(workers).toHaveLength(1);

    const active = workers[0];
    expect(active).toBeDefined();
    active?.emitMessage({ type: 'progress', progress: 0.5 });
    expect(progress).toHaveBeenCalledWith(0.5);

    active?.emitMessage({ type: 'result', data: 42 });
    await expect(promise).resolves.toBe(42);
    expect(active?.terminated).toBe(true);
    expect(runner.isRunning()).toBe(false);
  });

  it('enforces single-concurrency execution and rejects overlapping jobs with WORKER_BUSY', async () => {
    const workers: FakeWorker[] = [];
    const runner = createEphemeralWorkerRunner<string, string>(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    }, parseString);

    const first = runner.run('first');
    await expect(runner.run('second')).rejects.toMatchObject({
      code: 'WORKER_BUSY',
    });
    expect(workers).toHaveLength(1);

    workers[0]?.emitMessage({ type: 'result', data: 'done' });
    await expect(first).resolves.toBe('done');
  });

  it('terminates immediately on explicit cancel, worker error, and dispose', async () => {
    const workers: FakeWorker[] = [];
    const runner = createEphemeralWorkerRunner<string, string>(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    }, parseString);

    // Cancel path
    const cancelledJob = runner.run('cancel-me');
    runner.cancel();
    await expect(cancelledJob).rejects.toBeInstanceOf(WorkerRunnerError);
    await expect(cancelledJob).rejects.toMatchObject({ code: 'WORKER_CANCELLED' });
    expect(workers[0]?.terminated).toBe(true);

    // Runtime error path
    const erroredJob = runner.run('error-me');
    workers[1]?.emitError('WASM trap');
    await expect(erroredJob).rejects.toMatchObject({ code: 'WORKER_RUNTIME_ERROR' });
    expect(workers[1]?.terminated).toBe(true);

    // Dispose path
    const disposedJob = runner.run('dispose-me');
    runner.dispose();
    await expect(disposedJob).rejects.toMatchObject({ code: 'WORKER_DISPOSED' });
    expect(workers[2]?.terminated).toBe(true);

    // Subsequent runs after dispose reject immediately
    await expect(runner.run('after-dispose')).rejects.toMatchObject({ code: 'WORKER_DISPOSED' });
  });

  it('preserves structured envelope.code on WorkerRunnerError.workerCode', async () => {
    const workers: FakeWorker[] = [];
    const runner = createEphemeralWorkerRunner<string, string>(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    }, parseString);

    const job = runner.run('fetch-model');
    workers[0]?.emitMessage({
      type: 'error',
      code: 'OFFLINE_UNCACHED',
      message: 'Cannot download model while offline.',
    });

    await expect(job).rejects.toMatchObject({
      code: 'WORKER_RUNTIME_ERROR',
      workerCode: 'OFFLINE_UNCACHED',
      message: 'Cannot download model while offline.',
    });
    expect(workers[0]?.terminated).toBe(true);
  });

  it('cancels immediately on pre-aborted or mid-flight AbortSignal', async () => {
    const workers: FakeWorker[] = [];
    const runner = createEphemeralWorkerRunner<string, string>(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    }, parseString);

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(runner.run('skip', { signal: preAborted.signal })).rejects.toMatchObject({
      code: 'WORKER_CANCELLED',
    });
    expect(workers).toHaveLength(0);

    const controller = new AbortController();
    const job = runner.run('in-flight', { signal: controller.signal });
    expect(workers).toHaveLength(1);
    controller.abort();
    await expect(job).rejects.toMatchObject({ code: 'WORKER_CANCELLED' });
    expect(workers[0]?.terminated).toBe(true);
  });
});

describe('bindEphemeralWorkerHandler', () => {
  it('routes progress, result transferables, and structured WorkerCodedError codes', async () => {
    const posted: Array<{ message: unknown; transfer?: Transferable[] }> = [];
    let listener: ((event: WorkerMessageEventLike) => void) | null = null;
    const scope: WorkerScopeLike = {
      addEventListener(_type, fn) {
        listener = fn;
      },
      postMessage(message, opts) {
        posted.push({ message, transfer: opts?.transfer });
      },
    };

    bindEphemeralWorkerHandler<string, Uint8Array>({
      scope,
      validate: (raw): raw is string => typeof raw === 'string',
      invalidRequestMessage: 'Bad payload',
      handle: async (req, ctx) => {
        if (req === 'fail') {
          throw new WorkerCodedError('WASM_UNAVAILABLE', 'WASM missing');
        }
        ctx.reportProgress(0.5);
        const bytes = new Uint8Array([1, 2, 3]);
        return { data: bytes, transfer: [bytes.buffer] };
      },
    });

    const dispatch = (data: unknown): void => {
      if (!listener) {
        throw new Error('Expected worker listener to be registered');
      }
      listener({ data });
    };

    dispatch(123);
    await Promise.resolve();
    expect(posted.at(-1)?.message).toEqual({ type: 'error', message: 'Bad payload' });

    dispatch('ok');
    await new Promise((r) => setTimeout(r, 0));
    expect(posted.slice(-2).map((entry) => entry.message)).toEqual([
      { type: 'progress', progress: 0.5 },
      { type: 'result', data: new Uint8Array([1, 2, 3]) },
    ]);
    expect(posted.at(-1)?.transfer).toHaveLength(1);

    dispatch('fail');
    await new Promise((r) => setTimeout(r, 0));
    expect(posted.at(-1)?.message).toEqual({
      type: 'error',
      code: 'WASM_UNAVAILABLE',
      message: 'WASM missing',
    });
  });
});
