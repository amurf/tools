export type WorkerRunnerErrorCode =
  | 'WORKER_BUSY'
  | 'WORKER_CANCELLED'
  | 'WORKER_RUNTIME_ERROR'
  | 'WORKER_DISPOSED';

export class WorkerRunnerError extends Error {
  readonly code: WorkerRunnerErrorCode;

  constructor(code: WorkerRunnerErrorCode, message: string) {
    super(message);
    this.name = 'WorkerRunnerError';
    this.code = code;
  }
}

export interface WorkerMessageEventLike {
  readonly data: unknown;
}

export interface WorkerErrorEventLike {
  readonly message?: string;
}

export interface WorkerLike {
  postMessage(message: unknown, transfer: Transferable[]): void;
  terminate(): void;
  addEventListener(type: 'message', listener: (event: WorkerMessageEventLike) => void): void;
  addEventListener(type: 'error', listener: (event: WorkerErrorEventLike) => void): void;
  removeEventListener(type: 'message', listener: (event: WorkerMessageEventLike) => void): void;
  removeEventListener(type: 'error', listener: (event: WorkerErrorEventLike) => void): void;
}

export type WorkerEnvelope<TResult> =
  | { readonly type: 'progress'; readonly progress: number }
  | { readonly type: 'result'; readonly data: TResult }
  | { readonly type: 'error'; readonly message: string; readonly code?: string };

export interface RunWorkerOptions {
  readonly transfer?: Transferable[];
  readonly onProgress?: (progress: number) => void;
}

export interface EphemeralWorkerRunner<TRequest, TResult> {
  readonly isRunning: () => boolean;
  readonly run: (payload: TRequest, options?: RunWorkerOptions) => Promise<TResult>;
  readonly cancel: () => void;
  readonly dispose: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Single-concurrency ephemeral Web Worker runner.
 * Spawns a fresh Worker per job and guarantees immediate `worker.terminate()`
 * on completion, explicit cancellation, runtime error, or caller unmount/dispose.
 */
export function createEphemeralWorkerRunner<TRequest, TResult>(
  createWorker: () => WorkerLike,
  parseResult: (raw: unknown) => TResult,
): EphemeralWorkerRunner<TRequest, TResult> {
  let activeWorker: WorkerLike | null = null;
  let activeAbort: ((reason: WorkerRunnerError) => void) | null = null;
  let disposed = false;

  function terminateActive(): void {
    const worker = activeWorker;
    activeWorker = null;
    activeAbort = null;
    if (worker) {
      worker.terminate();
    }
  }

  function run(payload: TRequest, options?: RunWorkerOptions): Promise<TResult> {
    if (disposed) {
      return Promise.reject(
        new WorkerRunnerError('WORKER_DISPOSED', 'Worker runner has been disposed.'),
      );
    }
    if (activeWorker !== null) {
      return Promise.reject(
        new WorkerRunnerError(
          'WORKER_BUSY',
          'Another job is already running in this single-concurrency worker runner.',
        ),
      );
    }

    let worker: WorkerLike;
    try {
      worker = createWorker();
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to initialize Web Worker.';
      return Promise.reject(new WorkerRunnerError('WORKER_RUNTIME_ERROR', msg));
    }

    activeWorker = worker;

    return new Promise<TResult>((resolve, reject) => {
      let settled = false;

      const finish = (cb: () => void): void => {
        if (settled) return;
        settled = true;
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        terminateActive();
        cb();
      };

      const handleMessage = (event: WorkerMessageEventLike): void => {
        const envelope = event.data;
        if (isRecord(envelope) && typeof envelope.type === 'string') {
          if (envelope.type === 'progress' && typeof envelope.progress === 'number') {
            options?.onProgress?.(envelope.progress);
            return;
          }
          if (envelope.type === 'error') {
            const message =
              typeof envelope.message === 'string' ? envelope.message : 'Worker job failed.';
            finish(() => reject(new WorkerRunnerError('WORKER_RUNTIME_ERROR', message)));
            return;
          }
          if (envelope.type === 'result' && 'data' in envelope) {
            try {
              const parsed = parseResult(envelope.data);
              finish(() => resolve(parsed));
            } catch (error: unknown) {
              const msg = error instanceof Error ? error.message : 'Invalid worker response.';
              finish(() => reject(new WorkerRunnerError('WORKER_RUNTIME_ERROR', msg)));
            }
            return;
          }
        }
        try {
          const parsed = parseResult(envelope);
          finish(() => resolve(parsed));
        } catch (error: unknown) {
          const msg = error instanceof Error ? error.message : 'Invalid worker response.';
          finish(() => reject(new WorkerRunnerError('WORKER_RUNTIME_ERROR', msg)));
        }
      };

      const handleError = (event: WorkerErrorEventLike): void => {
        const message = event.message ?? 'Unexpected Web Worker error.';
        finish(() => reject(new WorkerRunnerError('WORKER_RUNTIME_ERROR', message)));
      };

      activeAbort = (reason: WorkerRunnerError): void => {
        finish(() => reject(reason));
      };

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);

      try {
        worker.postMessage(payload, options?.transfer ?? []);
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Failed to post message to worker.';
        finish(() => reject(new WorkerRunnerError('WORKER_RUNTIME_ERROR', msg)));
      }
    });
  }

  function cancel(): void {
    if (activeAbort) {
      activeAbort(new WorkerRunnerError('WORKER_CANCELLED', 'Operation cancelled by user.'));
    } else {
      terminateActive();
    }
  }

  function dispose(): void {
    disposed = true;
    if (activeAbort) {
      activeAbort(new WorkerRunnerError('WORKER_DISPOSED', 'Worker runner disposed on cleanup.'));
    } else {
      terminateActive();
    }
  }

  return {
    isRunning: () => activeWorker !== null,
    run,
    cancel,
    dispose,
  };
}
