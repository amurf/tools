import {
  createEphemeralWorkerRunner,
  evaluateGuardrails,
  loadHtmlImage,
  toExactArrayBuffer,
  WorkerRunnerError,
  type DeviceProfile,
  type EphemeralWorkerRunner,
  type WorkerLike,
} from '@suite/core';
import {
  computeResizedDimensions,
  formatToMime,
  hasWebpSignature,
  type ResolvedImageFormat,
} from './compress-utils.ts';

export class ImageCompressError extends Error {
  readonly code:
    | 'DECODE_FAILED'
    | 'CANVAS_LIMIT_EXCEEDED'
    | 'WASM_UNAVAILABLE'
    | 'ENCODE_FAILED'
    | 'CANCELLED';

  constructor(
    code:
      | 'DECODE_FAILED'
      | 'CANVAS_LIMIT_EXCEEDED'
      | 'WASM_UNAVAILABLE'
      | 'ENCODE_FAILED'
      | 'CANCELLED',
    message: string,
  ) {
    super(message);
    this.name = 'ImageCompressError';
    this.code = code;
  }
}

interface WorkerPayload {
  readonly format: ResolvedImageFormat;
  readonly quality: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}

export interface DecodedImageInfo {
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly rgba: Uint8ClampedArray;
}

export interface EncodedImageResult {
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
  readonly usedNativeFallback: boolean;
}

function parseUint8Array(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array && raw.byteLength > 0) {
    return raw;
  }
  throw new Error('Compression worker returned invalid binary output.');
}

async function decodeFileToImageElement(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(url);
    if (!img) {
      throw new Error('Could not decode image file.');
    }
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Decodes an image file onto a temporary Canvas at target dimensions (stripping EXIF/GPS),
 * extracts RGBA bytes, and immediately zeros the canvas to release iOS Safari canvas memory.
 */
export async function decodeImageToRgba(
  file: File,
  maxWidth?: number | null,
  maxHeight?: number | null,
  device?: DeviceProfile,
): Promise<DecodedImageInfo> {
  const img = await decodeFileToImageElement(file);
  const naturalWidth = img.naturalWidth;
  const naturalHeight = img.naturalHeight;
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    throw new ImageCompressError('DECODE_FAILED', 'Image has invalid dimensions.');
  }

  const { width, height } = computeResizedDimensions(
    naturalWidth,
    naturalHeight,
    maxWidth,
    maxHeight,
  );

  // Enforce iOS Safari 16 MP Canvas limit BEFORE allocating the Canvas backing store.
  if (device) {
    const pixelCheck = evaluateGuardrails({
      toolId: 'compress',
      device,
      imageWidth: width,
      imageHeight: height,
    });
    if (pixelCheck.fatalFlags.exceedsIosCanvasLimit) {
      throw new ImageCompressError(
        'CANVAS_LIMIT_EXCEEDED',
        'Image exceeds iOS Safari 16 MP Canvas limit. Set a max width or height (e.g., 4096 px) to optimize safely.',
      );
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new ImageCompressError('DECODE_FAILED', 'Canvas 2D context unavailable.');
    }
    ctx.drawImage(img, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return {
      naturalWidth,
      naturalHeight,
      targetWidth: width,
      targetHeight: height,
      rgba: imageData.data,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Native Canvas JPEG/PNG fallback when offline and @jsquash WASM codecs are not yet cached.
 * Never used for WebP because Safari silently falls back to PNG.
 */
export async function encodeWithNativeCanvas(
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
      throw new ImageCompressError('ENCODE_FAILED', 'Canvas 2D context unavailable.');
    }
    const clamped = new Uint8ClampedArray(rgba.byteLength);
    clamped.set(rgba);
    const imageData = new ImageData(clamped, width, height);
    ctx.putImageData(imageData, 0, 0);
    const mime = formatToMime(format);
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
      throw new ImageCompressError('ENCODE_FAILED', `Browser failed to emit ${mime}.`);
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
    canvas.width = 0;
    canvas.height = 0;
  }
}

export interface ImageCodecRunner {
  readonly encode: (options: {
    readonly rgba: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
    readonly format: ResolvedImageFormat;
    readonly quality: number;
    readonly allowNativeFallback?: boolean;
  }) => Promise<EncodedImageResult>;
  readonly cancel: () => void;
  readonly dispose: () => void;
}

export interface CreateImageCodecRunnerOptions {
  readonly createWorker?: () => WorkerLike;
}

function isLikelyWasmLoadError(message: string): boolean {
  return /wasm|failed to fetch|dynamically imported|module|network|load|404|503|offline|instantiate/i.test(
    message,
  );
}

export function createImageCodecRunner(
  runnerOptions: CreateImageCodecRunnerOptions = {},
): ImageCodecRunner {
  const runner: EphemeralWorkerRunner<WorkerPayload, Uint8Array> = createEphemeralWorkerRunner(
    runnerOptions.createWorker ??
      (() => new Worker(new URL('./compress.worker.ts', import.meta.url), { type: 'module' })),
    parseUint8Array,
  );

  async function encode(options: {
    readonly rgba: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
    readonly format: ResolvedImageFormat;
    readonly quality: number;
    readonly allowNativeFallback?: boolean;
  }): Promise<EncodedImageResult> {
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
        throw new ImageCompressError('ENCODE_FAILED', 'WebP encoder did not produce valid WebP.');
      }

      const mime = formatToMime(options.format);
      const blob = new Blob([toExactArrayBuffer(bytes)], { type: mime });
      if (blob.type !== mime) {
        throw new ImageCompressError('ENCODE_FAILED', `Unexpected output MIME type: ${blob.type}`);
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
      if (error instanceof ImageCompressError) {
        throw error;
      }
      if (error instanceof WorkerRunnerError) {
        if (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED') {
          throw new ImageCompressError('CANCELLED', 'Image compression cancelled.');
        }
        if (error.code === 'WORKER_BUSY') {
          throw new ImageCompressError(
            'ENCODE_FAILED',
            'Image encoder is busy with another job. Please retry.',
          );
        }
      }

      const rawMessage = error instanceof Error ? error.message : '';
      const wasmLoadFailure =
        Boolean(options.allowNativeFallback) || isLikelyWasmLoadError(rawMessage);

      // If offline and JPEG/PNG fallback is enabled, gracefully encode via native Canvas
      if (
        wasmLoadFailure &&
        options.allowNativeFallback &&
        (options.format === 'jpeg' || options.format === 'png')
      ) {
        return encodeWithNativeCanvas(
          options.rgba,
          options.width,
          options.height,
          options.format,
          options.quality,
        );
      }

      if (wasmLoadFailure) {
        throw new ImageCompressError(
          'WASM_UNAVAILABLE',
          `Could not load the ${options.format.toUpperCase()} WASM encoder (it may need a one-time download while online).`,
        );
      }

      throw new ImageCompressError(
        'ENCODE_FAILED',
        rawMessage || `Failed to encode ${options.format.toUpperCase()} image locally.`,
      );
    }
  }

  return {
    encode,
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
