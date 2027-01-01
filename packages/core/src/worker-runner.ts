export type WorkerRunnerErrorCode =
  | 'WORKER_BUSY'
  | 'WORKER_CANCELLED'
  | 'WORKER_RUNTIME_ERROR'
  | 'WORKER_DISPOSED';

const HEAVY_ASSET_UNAVAILABLE_CODES = new Set([
  'HEAVY_ASSET_UNAVAILABLE',
  'NETWORK_ERROR',
  'INVALID_ASSET_URL',
  'INVALID_URL',
]);

export function classifyHeavyAssetWorkerCode(
  code: string | undefined,
): 'offline-uncached' | 'unavailable' | null {
  if (!code) return null;
  if (code === 'OFFLINE_UNCACHED') return 'offline-uncached';
  if (HEAVY_ASSET_UNAVAILABLE_CODES.has(code)) return 'unavailable';
  return null;
}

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

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function createEphemeralWorkerRunner<TRequest, TResult>(
  createWorker: () => WorkerLike,
  parseResult: (raw: unknown) => TResult,
): EphemeralWorkerRunner<TRequest, TResult> {
  let activeWorker: WorkerLike | null = null;
  let activeAbort: ((reason: WorkerRunnerError) => void) | null = null;
  let disposed = false;

  const terminateActive = (): void => {
    const worker = activeWorker;
    activeWorker = null;
    activeAbort = null;
    worker?.terminate();
  };

  const abortWith = (code: WorkerRunnerErrorCode, msg: string): void => {
    if (activeAbort) activeAbort(new WorkerRunnerError(code, msg));
    else terminateActive();
  };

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
      return Promise.reject(
        new WorkerRunnerError(
          'WORKER_RUNTIME_ERROR',
          error instanceof Error ? error.message : 'Failed to initialize Web Worker.',
        ),
      );
    }
    activeWorker = worker;

    return new Promise<TResult>((resolve, reject) => {
      let settled = false;
      const signal = options?.signal;

      const finish = (cb: () => void): void => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onSignalAbort);
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        terminateActive();
        cb();
      };

      const onSignalAbort = (): void =>
        finish(() =>
          reject(new WorkerRunnerError('WORKER_CANCELLED', 'Operation cancelled by user.')),
        );

      const resolveParsed = (raw: unknown): void => {
        try {
          const parsed = parseResult(raw);
          finish(() => resolve(parsed));
        } catch (error: unknown) {
          finish(() =>
            reject(
              new WorkerRunnerError(
                'WORKER_RUNTIME_ERROR',
                error instanceof Error ? error.message : 'Invalid worker response.',
              ),
            ),
          );
        }
      };

      const handleMessage = (event: WorkerMessageEventLike): void => {
        const env = event.data;
        if (isObj(env) && typeof env.type === 'string') {
          if (env.type === 'progress' && typeof env.progress === 'number') {
            options?.onProgress?.(env.progress);
            return;
          }
          if (env.type === 'error') {
            const msg = typeof env.message === 'string' ? env.message : 'Worker job failed.';
            const code = typeof env.code === 'string' && env.code.length > 0 ? env.code : undefined;
            finish(() => reject(new WorkerRunnerError('WORKER_RUNTIME_ERROR', msg, code)));
            return;
          }
          if (env.type === 'result' && 'data' in env) {
            resolveParsed(env.data);
            return;
          }
        }
        resolveParsed(env);
      };

      const handleError = (event: WorkerErrorEventLike): void =>
        finish(() =>
          reject(
            new WorkerRunnerError(
              'WORKER_RUNTIME_ERROR',
              event.message ?? 'Unexpected Web Worker error.',
            ),
          ),
        );

      activeAbort = (reason) => finish(() => reject(reason));
      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);
      signal?.addEventListener('abort', onSignalAbort, { once: true });

      try {
        worker.postMessage(payload, options?.transfer ?? []);
      } catch (error: unknown) {
        finish(() =>
          reject(
            new WorkerRunnerError(
              'WORKER_RUNTIME_ERROR',
              error instanceof Error ? error.message : 'Failed to post message to worker.',
            ),
          ),
        );
      }
    });
  }

  return {
    isRunning: () => activeWorker !== null,
    run,
    cancel: () => abortWith('WORKER_CANCELLED', 'Operation cancelled by user.'),
    dispose: () => {
      disposed = true;
      abortWith('WORKER_DISPOSED', 'Worker runner disposed on cleanup.');
    },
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

function resolveDefaultWorkerScope(): WorkerScopeLike | null {
  if (
    typeof self === 'undefined' ||
    typeof self.postMessage !== 'function' ||
    typeof self.addEventListener !== 'function'
  ) {
    return null;
  }
  return {
    addEventListener: (type, listener) => self.addEventListener(type, listener),
    postMessage: (message, opts) => self.postMessage(message, { transfer: opts?.transfer ?? [] }),
  };
}

export interface LoopbackWorker extends WorkerLike {
  readonly isTerminated: () => boolean;
}

/**
 * Connects a `WorkerScopeLike` binder (e.g. `bindEphemeralWorkerHandler`) to an in-process
 * `WorkerLike` so tests exercise request validation, handler logic, progress, error mapping,
 * and termination end-to-end without spawning a browser Web Worker.
 */
export function createLoopbackWorker(bind: (scope: WorkerScopeLike) => void): LoopbackWorker {
  type CombinedListener = (event: WorkerMessageEventLike & WorkerErrorEventLike) => void;
  const hostMessageListeners = new Set<CombinedListener>();
  const hostErrorListeners = new Set<CombinedListener>();
  const workerMessageListeners = new Set<(event: WorkerMessageEventLike) => void>();
  let terminated = false;

  const scope: WorkerScopeLike = {
    addEventListener(_type, listener) {
      workerMessageListeners.add(listener);
    },
    postMessage(message) {
      if (terminated) return;
      queueMicrotask(() => {
        if (terminated) return;
        for (const listener of hostMessageListeners) listener({ data: message });
      });
    },
  };

  bind(scope);

  function addEventListener(
    type: 'message',
    listener: (event: WorkerMessageEventLike) => void,
  ): void;
  function addEventListener(type: 'error', listener: (event: WorkerErrorEventLike) => void): void;
  function addEventListener(type: 'message' | 'error', listener: CombinedListener): void {
    if (type === 'message') hostMessageListeners.add(listener);
    else hostErrorListeners.add(listener);
  }

  function removeEventListener(
    type: 'message',
    listener: (event: WorkerMessageEventLike) => void,
  ): void;
  function removeEventListener(
    type: 'error',
    listener: (event: WorkerErrorEventLike) => void,
  ): void;
  function removeEventListener(type: 'message' | 'error', listener: CombinedListener): void {
    if (type === 'message') hostMessageListeners.delete(listener);
    else hostErrorListeners.delete(listener);
  }

  return {
    isTerminated: () => terminated,
    postMessage(message) {
      if (terminated) return;
      queueMicrotask(() => {
        if (terminated) return;
        for (const listener of workerMessageListeners) listener({ data: message });
      });
    },
    terminate() {
      terminated = true;
      hostMessageListeners.clear();
      hostErrorListeners.clear();
      workerMessageListeners.clear();
    },
    addEventListener,
    removeEventListener,
  };
}

export function bindEphemeralWorkerHandler<TRequest, TResult>(
  options: BindEphemeralWorkerOptions<TRequest, TResult>,
): void {
  const scope = options.scope ?? resolveDefaultWorkerScope();
  if (!scope) return;
  const post = (envelope: WorkerEnvelope<TResult>, transfer?: Transferable[]): void =>
    scope.postMessage(envelope, { transfer: transfer?.length ? transfer : [] });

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
          reportProgress: (progress) => post({ type: 'progress', progress }),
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
        const rawCode: unknown = isObj(error) && 'code' in error ? Reflect.get(error, 'code') : '';
        const code = typeof rawCode === 'string' && rawCode.length > 0 ? rawCode : undefined;
        post({
          type: 'error',
          message:
            error instanceof Error
              ? error.message
              : (options.defaultErrorMessage ?? 'Worker job failed.'),
          ...(code ? { code } : {}),
        });
      }
    })();
  });
}
