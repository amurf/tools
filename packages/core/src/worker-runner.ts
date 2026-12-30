export type WorkerRunnerErrorCode =
  | 'WORKER_BUSY'
  | 'WORKER_CANCELLED'
  | 'WORKER_RUNTIME_ERROR'
  | 'WORKER_DISPOSED';

export class WorkerRunnerError extends Error {
  readonly code: WorkerRunnerErrorCode;
  readonly workerCode?: string;

  constructor(code: WorkerRunnerErrorCode, message: string, workerCode?: string) {
    super(message);
    this.name = 'WorkerRunnerError';
    this.code = code;
    this.workerCode = workerCode;
  }
}

export class WorkerCodedError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'WorkerCodedError';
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
  readonly signal?: AbortSignal;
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

    if (options?.signal?.aborted) {
      return Promise.reject(
        new WorkerRunnerError('WORKER_CANCELLED', 'Operation cancelled by user.'),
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
      const signal = options?.signal;

      const onSignalAbort = (): void => {
        finish(() =>
          reject(new WorkerRunnerError('WORKER_CANCELLED', 'Operation cancelled by user.')),
        );
      };

      const finish = (cb: () => void): void => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onSignalAbort);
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
            const workerCode =
              typeof envelope.code === 'string' && envelope.code.length > 0
                ? envelope.code
                : undefined;
            finish(() =>
              reject(new WorkerRunnerError('WORKER_RUNTIME_ERROR', message, workerCode)),
            );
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
      signal?.addEventListener('abort', onSignalAbort, { once: true });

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

export interface WorkerHandlerContext {
  readonly reportProgress: (progress: number) => void;
}

export interface WorkerHandlerResult<TResult> {
  readonly data: TResult;
  readonly transfer?: Transferable[];
}

export interface WorkerScopeLike {
  addEventListener(type: 'message', listener: (event: WorkerMessageEventLike) => void): void;
  postMessage(message: unknown, optionsOrTransfer?: { readonly transfer?: Transferable[] }): void;
}

export interface BindEphemeralWorkerOptions<TRequest, TResult> {
  readonly validate: (raw: unknown) => raw is TRequest;
  readonly invalidRequestMessage?: string;
  readonly defaultErrorMessage?: string;
  readonly mapError?: (error: unknown) => { readonly message: string; readonly code?: string };
  readonly scope?: WorkerScopeLike;
  readonly handle: (
    request: TRequest,
    context: WorkerHandlerContext,
  ) => Promise<WorkerHandlerResult<TResult>> | WorkerHandlerResult<TResult>;
}

function readStructuredErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const code: unknown = Reflect.get(error, 'code');
  return typeof code === 'string' && code.length > 0 ? code : undefined;
}

function resolveDefaultWorkerScope(): WorkerScopeLike | null {
  if (
    typeof self === 'undefined' ||
    typeof self.postMessage !== 'function' ||
    typeof self.addEventListener !== 'function'
  ) {
    return null;
  }
  return {
    addEventListener(type, listener) {
      self.addEventListener(type, listener);
    },
    postMessage(message, optionsOrTransfer) {
      const transfer = optionsOrTransfer?.transfer ?? [];
      self.postMessage(message, { transfer });
    },
  };
}

/**
 * Binds an ephemeral Web Worker's `message` listener using the canonical
 * `WorkerEnvelope` protocol (`progress` / `result` / `error` with structured `code`).
 * Safe to import in Node unit tests (no-ops when `self.postMessage` is absent).
 */
export function bindEphemeralWorkerHandler<TRequest, TResult>(
  options: BindEphemeralWorkerOptions<TRequest, TResult>,
): void {
  const scope = options.scope ?? resolveDefaultWorkerScope();
  if (!scope) return;

  const post = (envelope: WorkerEnvelope<TResult>, transfer?: Transferable[]): void => {
    if (transfer && transfer.length > 0) {
      scope.postMessage(envelope, { transfer });
    } else {
      scope.postMessage(envelope, { transfer: [] });
    }
  };

  scope.addEventListener('message', (event: WorkerMessageEventLike) => {
    void (async () => {
      try {
        if (!options.validate(event.data)) {
          post({
            type: 'error',
            message: options.invalidRequestMessage ?? 'Invalid worker request.',
          });
          return;
        }

        const result = await options.handle(event.data, {
          reportProgress: (progress: number) => {
            post({ type: 'progress', progress });
          },
        });

        post({ type: 'result', data: result.data }, result.transfer);
      } catch (error: unknown) {
        if (options.mapError) {
          const mapped = options.mapError(error);
          post({
            type: 'error',
            message: mapped.message,
            ...(mapped.code ? { code: mapped.code } : {}),
          });
          return;
        }
        const message =
          error instanceof Error
            ? error.message
            : (options.defaultErrorMessage ?? 'Worker job failed.');
        const code = readStructuredErrorCode(error);
        post({
          type: 'error',
          message,
          ...(code ? { code } : {}),
        });
      }
    })();
  });
}
