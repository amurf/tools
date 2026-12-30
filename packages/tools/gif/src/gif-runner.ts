import { createEphemeralWorkerRunner, WorkerRunnerError, type WorkerLike } from '@tools/core';
import type { GifEncodeRequest } from './gif-encoder.ts';

export type GifEncodeErrorCode = 'ENCODE_FAILED' | 'CANCELLED' | 'WORKER_UNAVAILABLE';

export class GifEncodeError extends Error {
  readonly code: GifEncodeErrorCode;

  constructor(code: GifEncodeErrorCode, message: string) {
    super(message);
    this.name = 'GifEncodeError';
    this.code = code;
  }
}

export interface GifEncoderRunner {
  readonly isRunning: () => boolean;
  readonly encode: (
    request: GifEncodeRequest,
    options?: { readonly onProgress?: (progress: number) => void },
  ) => Promise<Uint8Array>;
  readonly cancel: () => void;
  readonly dispose: () => void;
}

export interface CreateGifEncoderRunnerOptions {
  readonly createWorker?: () => WorkerLike;
}

function parseGifBytes(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array && raw.byteLength >= 7) return raw;
  throw new Error('GIF worker returned invalid binary output.');
}

function defaultCreateWorker(): WorkerLike {
  return new Worker(new URL('./gif.worker.ts', import.meta.url), { type: 'module' });
}

export function createGifEncoderRunner(options?: CreateGifEncoderRunnerOptions): GifEncoderRunner {
  const runner = createEphemeralWorkerRunner<GifEncodeRequest, Uint8Array>(
    options?.createWorker ?? defaultCreateWorker,
    parseGifBytes,
  );

  return {
    isRunning: () => runner.isRunning(),
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
    async encode(request, encodeOptions) {
      const frames = request.frames.map((frame) => new Uint8ClampedArray(frame));
      try {
        return await runner.run(
          { ...request, frames },
          { transfer: frames.map((f) => f.buffer), onProgress: encodeOptions?.onProgress },
        );
      } catch (error: unknown) {
        if (error instanceof GifEncodeError) throw error;
        if (
          error instanceof WorkerRunnerError &&
          (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED')
        ) {
          throw new GifEncodeError('CANCELLED', 'GIF encoding cancelled.');
        }
        throw new GifEncodeError(
          'ENCODE_FAILED',
          error instanceof Error ? error.message : 'GIF encoding failed.',
        );
      }
    },
  };
}
