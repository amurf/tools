import {
  createEphemeralWorkerRunner,
  toExactArrayBuffer,
  WorkerRunnerError,
  type EphemeralWorkerRunner,
  type WorkerLike,
} from '@suite/core';
import {
  hasWebpSignature,
  imageFormatToMime,
  releaseCanvas,
  type ImageCodecFormat,
} from './canvas-clamping.ts';

export type ImageEngineErrorCode =
  | 'DECODE_FAILED'
  | 'CANVAS_LIMIT_EXCEEDED'
  | 'WASM_UNAVAILABLE'
  | 'ENCODE_FAILED'
  | 'CANCELLED';

export class ImageEngineError extends Error {
  readonly code: ImageEngineErrorCode;

  constructor(code: ImageEngineErrorCode, message: string) {
    super(message);
    this.name = 'ImageEngineError';
    this.code = code;
  }
}

interface WorkerPayload {
  readonly format: ImageCodecFormat;
  readonly quality: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}

export interface EncodeImageOptions {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly format: ImageCodecFormat;
  readonly quality: number;
  readonly allowNativeFallback?: boolean;
}

export interface EncodedImageResult {
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
  readonly usedNativeFallback: boolean;
}

export interface ImageCodecRunner {
  readonly encode: (options: EncodeImageOptions) => Promise<EncodedImageResult>;
  readonly cancel: () => void;
  readonly dispose: () => void;
}

export interface CreateImageCodecRunnerOptions {
  /** Optional custom worker factory (primarily for unit tests). */
  readonly createWorker?: () => WorkerLike;
}

function parseUint8Array(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array && raw.byteLength > 0) {
    return raw;
  }
  throw new Error('Image codec worker returned invalid binary output.');
}

/**
 * Native Canvas JPEG/PNG fallback when offline and @jsquash WASM codecs are not yet cached.
 * Never used for WebP because Safari silently falls back to PNG.
 */
export async function encodeRgbaWithNativeCanvas(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  format: 'jpeg' | 'png',
  quality: number,
): Promise<EncodedImageResult> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new ImageEngineError('ENCODE_FAILED', 'Canvas 2D context unavailable.');
    }
    const clamped = new Uint8ClampedArray(rgba.byteLength);
    clamped.set(rgba);
    const imageData = new ImageData(clamped, width, height);
    ctx.putImageData(imageData, 0, 0);
    const mime = imageFormatToMime(format);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Native canvas encoding failed.'));
        },
        mime,
        format === 'jpeg' ? quality / 100 : undefined,
      );
    });
    if (blob.type !== mime) {
      throw new ImageEngineError('ENCODE_FAILED', `Browser failed to emit ${mime}.`);
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return {
      blob,
      bytes,
      width,
      height,
      mime,
      usedNativeFallback: true,
    };
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * Creates an ephemeral `@jsquash/{jpeg,oxipng,webp}` codec runner that terminates its Web Worker
 * immediately after each encode, cancellation, error, or dispose call.
 */
export function createImageCodecRunner(
  runnerOptions: CreateImageCodecRunnerOptions = {},
): ImageCodecRunner {
  const workerFactory =
    runnerOptions.createWorker ??
    (() => new Worker(new URL('./image-codec.worker.ts', import.meta.url), { type: 'module' }));

  const runner: EphemeralWorkerRunner<WorkerPayload, Uint8Array> = createEphemeralWorkerRunner(
    workerFactory,
    parseUint8Array,
  );

  async function encode(options: EncodeImageOptions): Promise<EncodedImageResult> {
    const rgbaCopy = new Uint8ClampedArray(options.rgba.byteLength);
    rgbaCopy.set(options.rgba);

    try {
      const bytes = await runner.run(
        {
          format: options.format,
          quality: options.quality,
          width: options.width,
          height: options.height,
          rgba: rgbaCopy,
        },
        { transfer: [rgbaCopy.buffer] },
      );

      if (options.format === 'webp' && !hasWebpSignature(bytes)) {
        throw new ImageEngineError('ENCODE_FAILED', 'WebP encoder did not produce valid WebP.');
      }

      const mime = imageFormatToMime(options.format);
      const blob = new Blob([toExactArrayBuffer(bytes)], { type: mime });
      if (blob.type !== mime) {
        throw new ImageEngineError('ENCODE_FAILED', `Unexpected output MIME type: ${blob.type}`);
      }

      return {
        blob,
        bytes,
        width: options.width,
        height: options.height,
        mime,
        usedNativeFallback: false,
      };
    } catch (error: unknown) {
      if (error instanceof ImageEngineError) {
        throw error;
      }
      if (
        error instanceof WorkerRunnerError &&
        (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED')
      ) {
        throw new ImageEngineError('CANCELLED', 'Image encoding cancelled.');
      }

      if (options.allowNativeFallback && (options.format === 'jpeg' || options.format === 'png')) {
        return encodeRgbaWithNativeCanvas(
          options.rgba,
          options.width,
          options.height,
          options.format,
          options.quality,
        );
      }

      throw new ImageEngineError(
        'WASM_UNAVAILABLE',
        `Could not load the ${options.format.toUpperCase()} WASM encoder (it may need a one-time download while online).`,
      );
    }
  }

  return {
    encode,
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
