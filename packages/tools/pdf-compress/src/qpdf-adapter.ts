import { createEphemeralWorkerRunner, WorkerRunnerError, type WorkerLike } from '@tools/core';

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

export type QpdfCompactOptions = { readonly signal?: AbortSignal };
export type QpdfCompactorRunner = {
  readonly compact: (bytes: Uint8Array, options?: QpdfCompactOptions) => Promise<Uint8Array>;
  readonly cancel: () => void;
  readonly dispose: () => void;
};
export type CreateQpdfCompactorRunnerOptions = { readonly createWorker?: () => WorkerLike };

const MSG = {
  encrypted: 'This PDF is password-protected or encrypted. Unlock it before compressing.',
  offline:
    "PDF compression isn't saved for offline use yet. Reconnect once (or download tools for offline use in About) and retry.",
} as const;

function parsePdfBytes(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array && raw.byteLength >= 5) return raw;
  throw new Error('QPDF worker returned invalid PDF output.');
}

function classifyWorkerError(err: unknown): PdfCompressError {
  if (err instanceof PdfCompressError) return err;
  if (err instanceof WorkerRunnerError) {
    if (err.code === 'WORKER_CANCELLED' || err.code === 'WORKER_DISPOSED')
      return new PdfCompressError('CANCELLED', 'PDF compression cancelled.');
    if (err.workerCode === 'ENCRYPTED_PDF')
      return new PdfCompressError('ENCRYPTED_PDF', MSG.encrypted);
    if (err.workerCode === 'WASM_UNAVAILABLE')
      return new PdfCompressError('WASM_UNAVAILABLE', MSG.offline);
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/password|encrypted/i.test(msg)) return new PdfCompressError('ENCRYPTED_PDF', MSG.encrypted);
  if (/failed to fetch|failed to load|networkerror|import|instantiate|worker failed/i.test(msg))
    return new PdfCompressError('WASM_UNAVAILABLE', MSG.offline);
  return new PdfCompressError(
    'PROCESSING_FAILED',
    msg || 'Could not structurally compact this PDF locally.',
  );
}

export function createQpdfCompactorRunner(
  opts: CreateQpdfCompactorRunnerOptions = {},
): QpdfCompactorRunner {
  const runner = createEphemeralWorkerRunner<{ readonly bytes: Uint8Array }, Uint8Array>(
    opts.createWorker ??
      (() => new Worker(new URL('./qpdf-compact.worker.ts', import.meta.url), { type: 'module' })),
    parsePdfBytes,
  );
  return {
    async compact(bytes, callOpts) {
      const copy = new Uint8Array(bytes);
      try {
        return await runner.run(
          { bytes: copy },
          { transfer: [copy.buffer], signal: callOpts?.signal },
        );
      } catch (err: unknown) {
        throw classifyWorkerError(err);
      }
    },
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
