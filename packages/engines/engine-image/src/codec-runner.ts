import {
  canvasToBlob,
  clampNumber,
  createEphemeralWorkerRunner,
  toExactArrayBuffer,
  WorkerRunnerError,
  type WorkerLike,
} from '@tools/core';
import {
  ImageEngineError,
  hasWebpSignature,
  imageFormatToMime,
  type ImageCodecFormat,
} from './canvas-clamping.ts';
import { stripJpegMetadata, stripPngMetadata, stripWebpMetadata } from './metadata-strip.ts';

type RgbaEncodeBase = {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly format: ImageCodecFormat;
};
type WorkerPayload = RgbaEncodeBase & { readonly quality: number };
export type CanvasToBlobLike = {
  width: number;
  height: number;
  toBlob(callback: BlobCallback, type?: string, quality?: number): void;
};
export type Canvas2DContextLike = {
  createImageData(width: number, height: number): ImageData;
  putImageData(imageData: ImageData, dx: number, dy: number): void;
};
export type Canvas2DLike = CanvasToBlobLike & {
  getContext(contextId: '2d'): Canvas2DContextLike | null;
};
export type EncodeCleanImageOptions = RgbaEncodeBase & {
  readonly quality?: number;
  readonly preferWasm?: boolean;
  readonly allowNativeFallback?: boolean;
  readonly createCanvas?: () => Canvas2DLike;
  readonly createWorker?: () => WorkerLike;
};
export type EncodeCanvasToCleanImageOptions = {
  readonly format: 'jpeg' | 'png';
  readonly quality?: number;
  readonly releaseAfter?: boolean;
};
export type EncodeImageOptions = RgbaEncodeBase & {
  readonly quality: number;
  readonly allowNativeFallback?: boolean;
};
export type EncodedImageResult = {
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
  readonly usedNativeFallback: boolean;
};
export type ImageCodecRunner = {
  readonly encode: (options: EncodeImageOptions) => Promise<EncodedImageResult>;
  readonly cancel: () => void;
  readonly dispose: () => void;
};
export type CreateImageCodecRunnerOptions = { readonly createWorker?: () => WorkerLike };

const STRIPPERS: Readonly<Record<ImageCodecFormat, (b: Uint8Array) => Uint8Array>> = {
  png: stripPngMetadata,
  jpeg: stripJpegMetadata,
  webp: stripWebpMetadata,
};
const WASM_ERR_RE =
  /wasm|failed to fetch|dynamically imported|module|network|load|404|503|offline|instantiate/i;
const parseUint8Array = (raw: unknown): Uint8Array => {
  if (raw instanceof Uint8Array && raw.byteLength > 0) return raw;
  throw new Error('Image codec worker returned invalid binary output.');
};

export async function encodeCanvasToCleanImage(
  canvas: CanvasToBlobLike,
  opts: EncodeCanvasToCleanImageOptions,
): Promise<EncodedImageResult> {
  const mime = imageFormatToMime(opts.format);
  const { width, height } = canvas;
  const q = opts.format === 'jpeg' ? clampNumber((opts.quality ?? 92) / 100, 0.05, 1) : undefined;
  try {
    const blob = await canvasToBlob(canvas, mime, q);
    if (!blob)
      throw new ImageEngineError(
        'ENCODE_FAILED',
        `Native canvas encoding failed for ${opts.format.toUpperCase()}.`,
      );
    if (blob.type && blob.type !== mime)
      throw new ImageEngineError('ENCODE_FAILED', `Browser failed to emit ${mime}.`);
    const raw = new Uint8Array(await blob.arrayBuffer());
    const bytes = STRIPPERS[opts.format](raw);
    const clean =
      bytes === raw && blob.type === mime
        ? blob
        : new Blob([toExactArrayBuffer(bytes)], { type: mime });
    return { blob: clean, bytes, width, height, mime, usedNativeFallback: true };
  } finally {
    if (opts.releaseAfter) [canvas.width, canvas.height] = [0, 0];
  }
}

export async function encodeRgbaWithNativeCanvas(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  format: 'jpeg' | 'png',
  quality: number,
  createCanvas?: () => Canvas2DLike,
): Promise<EncodedImageResult> {
  const canvas = Object.assign(createCanvas ? createCanvas() : document.createElement('canvas'), {
    width,
    height,
  });
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new ImageEngineError('ENCODE_FAILED', 'Canvas 2D context unavailable.');
    const img = ctx.createImageData(width, height);
    img.data.set(rgba);
    ctx.putImageData(img, 0, 0);
    return await encodeCanvasToCleanImage(canvas, { format, quality });
  } finally {
    [canvas.width, canvas.height] = [0, 0];
  }
}

export async function encodeCleanImage(opts: EncodeCleanImageOptions): Promise<EncodedImageResult> {
  const quality = clampNumber(Math.round(opts.quality ?? 92), 1, 100);
  if (opts.format === 'webp' || opts.preferWasm) {
    const runner = createImageCodecRunner({ createWorker: opts.createWorker });
    try {
      return await runner.encode({
        ...opts,
        quality,
        allowNativeFallback: opts.allowNativeFallback ?? false,
      });
    } finally {
      runner.dispose();
    }
  }
  return encodeRgbaWithNativeCanvas(
    opts.rgba,
    opts.width,
    opts.height,
    opts.format,
    quality,
    opts.createCanvas,
  );
}

export function createImageCodecRunner(
  runnerOpts: CreateImageCodecRunnerOptions = {},
): ImageCodecRunner {
  const runner = createEphemeralWorkerRunner<WorkerPayload, Uint8Array>(
    runnerOpts.createWorker ??
      (() => new Worker(new URL('./image-codec.worker.ts', import.meta.url), { type: 'module' })),
    parseUint8Array,
  );
  return {
    async encode({ format, quality, width, height, rgba, allowNativeFallback }) {
      const rgbaCopy = rgba.slice();
      try {
        const raw = await runner.run(
          { format, quality, width, height, rgba: rgbaCopy },
          { transfer: [rgbaCopy.buffer] },
        );
        if (format === 'webp' && !hasWebpSignature(raw))
          throw new ImageEngineError('ENCODE_FAILED', 'WebP encoder did not produce valid WebP.');
        const bytes = STRIPPERS[format](raw);
        const mime = imageFormatToMime(format);
        const blob = new Blob([toExactArrayBuffer(bytes)], { type: mime });
        if (blob.type !== mime)
          throw new ImageEngineError('ENCODE_FAILED', `Unexpected output MIME type: ${blob.type}`);
        return { blob, bytes, width, height, mime, usedNativeFallback: false };
      } catch (error: unknown) {
        if (error instanceof ImageEngineError) throw error;
        if (error instanceof WorkerRunnerError) {
          if (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED')
            throw new ImageEngineError('CANCELLED', 'Image encoding cancelled.');
          if (error.code === 'WORKER_BUSY')
            throw new ImageEngineError(
              'ENCODE_FAILED',
              'Image encoder is busy with another job. Please retry.',
            );
        }
        const wasmErr = WASM_ERR_RE.test(error instanceof Error ? error.message : '');
        if (wasmErr && allowNativeFallback && format !== 'webp') {
          return encodeRgbaWithNativeCanvas(rgba, width, height, format, quality);
        }
        const label = format.toUpperCase();
        throw new ImageEngineError(
          wasmErr ? 'WASM_UNAVAILABLE' : 'ENCODE_FAILED',
          wasmErr
            ? `Could not load the ${label} WASM encoder (it may need a one-time download while online).`
            : `Failed to encode ${label} image locally.`,
        );
      }
    },
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
