import {
  WorkerRunnerError,
  clampNumber,
  createEphemeralWorkerRunner,
  type WorkerLike,
} from '@tools/core';

export interface GifEncodeRequest {
  readonly width: number;
  readonly height: number;
  readonly frames: readonly Uint8ClampedArray[];
  readonly delayMs: number;
  readonly maxColors: number;
  readonly loop: boolean;
}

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

export async function encodeRgbaFramesToGif(
  request: GifEncodeRequest,
  onProgress?: (progress: number) => void,
): Promise<Uint8Array> {
  const { width, height, frames, delayMs, maxColors, loop } = request;
  if (width <= 0 || height <= 0 || frames.length === 0) {
    throw new Error('GIF encoder requires non-empty frames and positive dimensions.');
  }

  const expectedBytes = width * height * 4;
  const clampedColors = clampNumber(Math.round(maxColors), 2, 256);
  const delay = Math.max(20, Math.round(delayMs));
  const repeat = loop ? 0 : -1;

  const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
  const encoder = GIFEncoder();

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (!frame || frame.byteLength !== expectedBytes) {
      throw new Error(`Frame ${i} has unexpected RGBA byte length.`);
    }
    const quantized = quantize(frame, clampedColors, { format: 'rgb565' });
    const palette = quantized.length > 0 ? quantized : ([[0, 0, 0]] as const);
    encoder.writeFrame(applyPalette(frame, palette, 'rgb565'), width, height, {
      palette,
      delay,
      repeat,
    });
    onProgress?.(Math.min(100, Math.round(((i + 1) / frames.length) * 100)));
  }

  encoder.finish();
  return new Uint8Array(encoder.bytes());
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
