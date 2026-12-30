import {
  canvasToBlob,
  createEphemeralWorkerRunner,
  toExactArrayBuffer,
  WorkerRunnerError,
  type EphemeralWorkerRunner,
  type WorkerLike,
} from '@suite/core';
import {
  ImageEngineError,
  hasWebpSignature,
  imageFormatToMime,
  type ImageCodecFormat,
  type ImageEngineErrorCode,
} from './canvas-clamping.ts';
import { stripJpegMetadata, stripPngMetadata, stripWebpMetadata } from './metadata-strip.ts';

export { ImageEngineError, type ImageEngineErrorCode };

interface WorkerPayload {
  readonly format: ImageCodecFormat;
  readonly quality: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}

export interface CanvasToBlobLike {
  width: number;
  height: number;
  toBlob(callback: BlobCallback, type?: string, quality?: number): void;
}

export interface Canvas2DContextLike {
  createImageData(width: number, height: number): ImageData;
  putImageData(imageData: ImageData, dx: number, dy: number): void;
}

export interface Canvas2DLike extends CanvasToBlobLike {
  getContext(contextId: '2d'): Canvas2DContextLike | null;
}

export interface EncodeCleanImageOptions {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly format: ImageCodecFormat;
  readonly quality?: number;
  readonly preferWasm?: boolean;
  readonly allowNativeFallback?: boolean;
  readonly createCanvas?: () => Canvas2DLike;
  readonly createWorker?: () => WorkerLike;
}
export interface EncodeCanvasToCleanImageOptions {
  readonly format: 'jpeg' | 'png';
  /** JPEG quality percentage (1–100). Ignored for PNG. Defaults to 92. */
  readonly quality?: number;
  /** Zeroes `canvas.width` and `canvas.height` in `finally` when true. Defaults to false. */
  readonly releaseAfter?: boolean;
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

function isLikelyWasmLoadError(message: string): boolean {
  return /wasm|failed to fetch|dynamically imported|module|network|load|404|503|offline|instantiate/i.test(
    message,
  );
}

/**
 * Encodes an existing Canvas to a metadata-free PNG or JPEG `Blob` + `Uint8Array`,
 * unconditionally stripping Safari/WebKit ImageIO `eXIf` / metadata segments before returning.
 */
export async function encodeCanvasToCleanImage(
  canvas: CanvasToBlobLike,
  options: EncodeCanvasToCleanImageOptions,
): Promise<EncodedImageResult> {
  const mime = imageFormatToMime(options.format);
  const width = canvas.width;
  const height = canvas.height;
  const clampedQuality =
    options.format === 'jpeg'
      ? Math.max(0.05, Math.min(1, (options.quality ?? 92) / 100))
      : undefined;

  try {
    const blob = await canvasToBlob(canvas, mime, clampedQuality);
    if (!blob) {
      throw new ImageEngineError(
        'ENCODE_FAILED',
        `Native canvas encoding failed for ${options.format.toUpperCase()}.`,
      );
    }

    if (blob.type && blob.type !== mime) {
      throw new ImageEngineError('ENCODE_FAILED', `Browser failed to emit ${mime}.`);
    }

    const rawBytes = new Uint8Array(await blob.arrayBuffer());
    const cleanBytes =
      options.format === 'png' ? stripPngMetadata(rawBytes) : stripJpegMetadata(rawBytes);
    const cleanBlob =
      cleanBytes === rawBytes && blob.type === mime
        ? blob
        : new Blob([toExactArrayBuffer(cleanBytes)], { type: mime });

    return {
      blob: cleanBlob,
      bytes: cleanBytes,
      width,
      height,
      mime,
      usedNativeFallback: true,
    };
  } finally {
    if (options.releaseAfter) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

/**
 * Native Canvas JPEG/PNG encoder (with unconditional metadata stripping) used directly or as
 * an offline fallback when @jsquash WASM codecs are not yet cached. Never used for WebP.
 */
export async function encodeRgbaWithNativeCanvas(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  format: 'jpeg' | 'png',
  quality: number,
  createCanvas?: () => Canvas2DLike,
): Promise<EncodedImageResult> {
  const canvas = createCanvas ? createCanvas() : document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new ImageEngineError('ENCODE_FAILED', 'Canvas 2D context unavailable.');
    }
    const imageData = ctx.createImageData(width, height);
    imageData.data.set(rgba);
    ctx.putImageData(imageData, 0, 0);
    return await encodeCanvasToCleanImage(canvas, { format, quality });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function stripEncodedMetadata(bytes: Uint8Array, format: ImageCodecFormat): Uint8Array {
  if (format === 'png') return stripPngMetadata(bytes);
  if (format === 'jpeg') return stripJpegMetadata(bytes);
  return stripWebpMetadata(bytes);
}

/**
 * Unified clean image encoder: encodes RGBA pixels to metadata-free PNG, JPEG, or WebP.
 * Uses an auto-disposed ephemeral WASM worker for WebP (or when `preferWasm` is true),
 * and native canvas + unconditional metadata stripping for PNG/JPEG.
 */
export async function encodeCleanImage(
  options: EncodeCleanImageOptions,
): Promise<EncodedImageResult> {
  const quality = Math.max(1, Math.min(100, Math.round(options.quality ?? 92)));
  if (options.format === 'webp' || options.preferWasm) {
    const runner = createImageCodecRunner({ createWorker: options.createWorker });
    try {
      return await runner.encode({
        rgba: options.rgba,
        width: options.width,
        height: options.height,
        format: options.format,
        quality,
        allowNativeFallback: options.allowNativeFallback ?? false,
      });
    } finally {
      runner.dispose();
    }
  }

  return encodeRgbaWithNativeCanvas(
    options.rgba,
    options.width,
    options.height,
    options.format,
    quality,
    options.createCanvas,
  );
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
      const rawBytes = await runner.run(
        {
          format: options.format,
          quality: options.quality,
          width: options.width,
          height: options.height,
          rgba: rgbaCopy,
        },
        { transfer: [rgbaCopy.buffer] },
      );

      if (options.format === 'webp' && !hasWebpSignature(rawBytes)) {
        throw new ImageEngineError('ENCODE_FAILED', 'WebP encoder did not produce valid WebP.');
      }

      const bytes = stripEncodedMetadata(rawBytes, options.format);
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
      if (error instanceof WorkerRunnerError) {
        if (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED') {
          throw new ImageEngineError('CANCELLED', 'Image encoding cancelled.');
        }
        if (error.code === 'WORKER_BUSY') {
          throw new ImageEngineError(
            'ENCODE_FAILED',
            'Image encoder is busy with another job. Please retry.',
          );
        }
      }

      const rawMessage = error instanceof Error ? error.message : '';
      const isWasmLoadErr = isLikelyWasmLoadError(rawMessage);

      if (
        isWasmLoadErr &&
        options.allowNativeFallback &&
        (options.format === 'jpeg' || options.format === 'png')
      ) {
        return encodeRgbaWithNativeCanvas(
          options.rgba,
          options.width,
          options.height,
          options.format,
          options.quality,
        );
      }

      if (isWasmLoadErr) {
        throw new ImageEngineError(
          'WASM_UNAVAILABLE',
          `Could not load the ${options.format.toUpperCase()} WASM encoder (it may need a one-time download while online).`,
        );
      }

      throw new ImageEngineError(
        'ENCODE_FAILED',
        `Failed to encode ${options.format.toUpperCase()} image locally.`,
      );
    }
  }

  return {
    encode,
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
