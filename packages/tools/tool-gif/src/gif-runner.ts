import {
  createEphemeralWorkerRunner,
  WorkerRunnerError,
  type EphemeralWorkerRunner,
  type WorkerLike,
} from '@suite/core';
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
  if (raw instanceof Uint8Array && raw.byteLength >= 7) {
    return raw;
  }
  throw new Error('GIF worker returned invalid binary output.');
}

function defaultCreateWorker(): WorkerLike {
  return new Worker(new URL('./gif.worker.ts', import.meta.url), { type: 'module' });
}

/**
 * Ephemeral single-threaded Web Worker runner for palette-optimized GIF encoding.
 * Immediately terminates the Worker on completion, cancel, error, or dispose.
 */
export function createGifEncoderRunner(options?: CreateGifEncoderRunnerOptions): GifEncoderRunner {
  const runner: EphemeralWorkerRunner<GifEncodeRequest, Uint8Array> = createEphemeralWorkerRunner(
    options?.createWorker ?? defaultCreateWorker,
    parseGifBytes,
  );

  async function encode(
    request: GifEncodeRequest,
    encodeOptions?: { readonly onProgress?: (progress: number) => void },
  ): Promise<Uint8Array> {
    const transferFrames: Uint8ClampedArray[] = [];
    const transferBuffers: Transferable[] = [];
    for (const frame of request.frames) {
      const copy = new Uint8ClampedArray(frame.byteLength);
      copy.set(frame);
      transferFrames.push(copy);
      transferBuffers.push(copy.buffer);
    }

    try {
      return await runner.run(
        {
          width: request.width,
          height: request.height,
          frames: transferFrames,
          delayMs: request.delayMs,
          maxColors: request.maxColors,
          loop: request.loop,
        },
        {
          transfer: transferBuffers,
          onProgress: encodeOptions?.onProgress,
        },
      );
    } catch (error: unknown) {
      if (error instanceof GifEncodeError) {
        throw error;
      }
      if (
        error instanceof WorkerRunnerError &&
        (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED')
      ) {
        throw new GifEncodeError('CANCELLED', 'GIF encoding cancelled.');
      }
      const message = error instanceof Error ? error.message : 'GIF encoding failed.';
      throw new GifEncodeError('ENCODE_FAILED', message);
    }
  }

  return {
    isRunning: () => runner.isRunning(),
    encode,
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
