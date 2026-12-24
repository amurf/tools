import { describe, expect, it, vi } from 'vite-plus/test';
import {
  createEphemeralWorkerRunner,
  WorkerRunnerError,
  type WorkerErrorEventLike,
  type WorkerLike,
  type WorkerMessageEventLike,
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
});
