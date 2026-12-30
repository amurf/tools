import {
  createEphemeralWorkerRunner,
  WorkerRunnerError,
  type EphemeralWorkerRunner,
  type WorkerLike,
} from '@suite/core';

export type PdfCompressErrorCode =
  | 'ENCRYPTED_PDF'
  | 'INVALID_PDF'
  | 'WASM_UNAVAILABLE'
  | 'CANCELLED'
  | 'PROCESSING_FAILED';

export class PdfCompressError extends Error {
  readonly code: PdfCompressErrorCode;

  constructor(code: PdfCompressErrorCode, message: string) {
    super(message);
    this.name = 'PdfCompressError';
    this.code = code;
  }
}

interface QpdfWorkerPayload {
  readonly bytes: Uint8Array;
}

export interface QpdfCompactOptions {
  readonly signal?: AbortSignal;
}

export interface QpdfCompactorRunner {
  readonly compact: (bytes: Uint8Array, options?: QpdfCompactOptions) => Promise<Uint8Array>;
  readonly cancel: () => void;
  readonly dispose: () => void;
}

export interface CreateQpdfCompactorRunnerOptions {
  /** Optional custom worker factory (primarily for unit tests). */
  readonly createWorker?: () => WorkerLike;
}

function parsePdfBytes(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array && raw.byteLength >= 5) {
    return raw;
  }
  throw new Error('QPDF worker returned invalid PDF output.');
}

function classifyWorkerError(error: unknown): PdfCompressError {
  if (error instanceof PdfCompressError) {
    return error;
  }
  if (
    error instanceof WorkerRunnerError &&
    (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED')
  ) {
    return new PdfCompressError('CANCELLED', 'PDF compression cancelled.');
  }

  if (error instanceof WorkerRunnerError && error.workerCode === 'ENCRYPTED_PDF') {
    return new PdfCompressError(
      'ENCRYPTED_PDF',
      'This PDF is password-protected or encrypted. Unlock it before compressing.',
    );
  }
  if (error instanceof WorkerRunnerError && error.workerCode === 'WASM_UNAVAILABLE') {
    return new PdfCompressError(
      'WASM_UNAVAILABLE',
      "PDF compression isn't saved for offline use yet. Reconnect once (or download tools for offline use in About) and retry.",
    );
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  if (/ENCRYPTED_PDF|password|encrypted/i.test(rawMessage)) {
    return new PdfCompressError(
      'ENCRYPTED_PDF',
      'This PDF is password-protected or encrypted. Unlock it before compressing.',
    );
  }
  if (
    /WASM_UNAVAILABLE|failed to fetch|failed to load|networkerror|import|instantiate|worker failed/i.test(
      rawMessage,
    )
  ) {
    return new PdfCompressError(
      'WASM_UNAVAILABLE',
      "PDF compression isn't saved for offline use yet. Reconnect once (or download tools for offline use in About) and retry.",
    );
  }

  return new PdfCompressError(
    'PROCESSING_FAILED',
    rawMessage || 'Could not structurally compact this PDF locally.',
  );
}

/**
 * Ephemeral single-threaded QPDF WebAssembly adapter.
 * Spawns a fresh module Worker per job and terminates it immediately on finish, cancel, error, or dispose.
 */
export function createQpdfCompactorRunner(
  options: CreateQpdfCompactorRunnerOptions = {},
): QpdfCompactorRunner {
  const workerFactory =
    options.createWorker ??
    (() => new Worker(new URL('./qpdf-compact.worker.ts', import.meta.url), { type: 'module' }));

  const runner: EphemeralWorkerRunner<QpdfWorkerPayload, Uint8Array> = createEphemeralWorkerRunner(
    workerFactory,
    parsePdfBytes,
  );

  async function compact(bytes: Uint8Array, callOptions?: QpdfCompactOptions): Promise<Uint8Array> {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    try {
      return await runner.run(
        { bytes: copy },
        { transfer: [copy.buffer], signal: callOptions?.signal },
      );
    } catch (error: unknown) {
      throw classifyWorkerError(error);
    }
  }

  return {
    compact,
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
