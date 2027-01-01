import {
  WorkerRunnerError,
  canvasToBlob,
  clampNumber,
  createEphemeralWorkerRunner,
  isRecord,
  toExactArrayBuffer,
  type WorkerLike,
} from '@tools/core';
import {
  ImageEngineError,
  hasWebpSignature,
  imageFormatToMime,
  type ImageCodecFormat,
} from './canvas-clamping.ts';
import { stripImageMetadataLossless } from './metadata-strip.ts';

type WorkerPayload = {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly format: ImageCodecFormat;
  readonly quality: number;
};

export type CanvasToBlobLike = {
  width: number;
  height: number;
  toBlob(callback: BlobCallback, type?: string, quality?: number): void;
};
export type Canvas2DReadContextLike = {
  getImageData?(
    sx: number,
    sy: number,
    sw: number,
    sh: number,
  ): { readonly data: Uint8ClampedArray };
};
export type Canvas2DContextLike = Canvas2DReadContextLike & {
  createImageData(width: number, height: number): ImageData;
  putImageData(imageData: ImageData, dx: number, dy: number): void;
};
export type Canvas2DLike = CanvasToBlobLike & {
  getContext(contextId: '2d'): Canvas2DContextLike | null;
};

export type EncodeRgbaInput = {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
};
export type EncodeCanvasInput = {
  readonly canvas: CanvasToBlobLike & {
    getContext?(contextId: '2d'): unknown;
  };
  readonly releaseAfter?: boolean;
};
export type EncodeImageOptions = (EncodeRgbaInput | EncodeCanvasInput) & {
  readonly format: ImageCodecFormat;
  readonly quality?: number;
  readonly signal?: AbortSignal;
  readonly allowNativeFallback?: boolean;
  readonly createCanvas?: () => Canvas2DLike;
};
export type EncodeCleanImageOptions = EncodeImageOptions & {
  readonly preferWasm?: boolean;
  readonly createWorker?: () => WorkerLike;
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

const WASM_ERR_RE =
  /wasm|failed to fetch|dynamically imported|module|network|load|404|503|offline|instantiate/i;

const parseUint8Array = (raw: unknown): Uint8Array => {
  if (raw instanceof Uint8Array && raw.byteLength > 0) return raw;
  throw new Error('Image codec worker returned invalid binary output.');
};

const isCanvasInput = (opts: EncodeImageOptions): opts is EncodeImageOptions & EncodeCanvasInput =>
  'canvas' in opts;

function releaseCanvasIfRequested(opts: EncodeImageOptions): void {
  if (isCanvasInput(opts) && opts.releaseAfter) [opts.canvas.width, opts.canvas.height] = [0, 0];
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ImageEngineError('CANCELLED', 'Image encoding cancelled.');
}

async function encodeCanvasNative(
  canvas: CanvasToBlobLike,
  format: 'jpeg' | 'png',
  quality: number,
  options?: { readonly releaseAfter?: boolean; readonly signal?: AbortSignal },
): Promise<EncodedImageResult> {
  const mime = imageFormatToMime(format);
  const { width, height } = canvas;
  const q = format === 'jpeg' ? clampNumber(quality / 100, 0.05, 1) : undefined;
  try {
    throwIfAborted(options?.signal);
    const blob = await canvasToBlob(canvas, mime, q);
    throwIfAborted(options?.signal);
    if (!blob) {
      throw new ImageEngineError(
        'ENCODE_FAILED',
        `Native canvas encoding failed for ${format.toUpperCase()}.`,
      );
    }
    if (blob.type && blob.type !== mime) {
      throw new ImageEngineError('ENCODE_FAILED', `Browser failed to emit ${mime}.`);
    }
    const raw = new Uint8Array(await blob.arrayBuffer());
    throwIfAborted(options?.signal);
    const bytes = stripImageMetadataLossless(raw).bytes;
    const clean =
      bytes === raw && blob.type === mime
        ? blob
        : new Blob([toExactArrayBuffer(bytes)], { type: mime });
    return { blob: clean, bytes, width, height, mime, usedNativeFallback: true };
  } finally {
    if (options?.releaseAfter) [canvas.width, canvas.height] = [0, 0];
  }
}

async function encodeRgbaNative(
  input: EncodeRgbaInput,
  format: 'jpeg' | 'png',
  quality: number,
  options?: { readonly createCanvas?: () => Canvas2DLike; readonly signal?: AbortSignal },
): Promise<EncodedImageResult> {
  throwIfAborted(options?.signal);
  const canvas: Canvas2DLike = options?.createCanvas
    ? options.createCanvas()
    : document.createElement('canvas');
  canvas.width = input.width;
  canvas.height = input.height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new ImageEngineError('ENCODE_FAILED', 'Canvas 2D context unavailable.');
    const img = ctx.createImageData(input.width, input.height);
    img.data.set(input.rgba);
    ctx.putImageData(img, 0, 0);
    return await encodeCanvasNative(canvas, format, quality, { signal: options?.signal });
  } finally {
    [canvas.width, canvas.height] = [0, 0];
  }
}

function extractRgba(opts: EncodeImageOptions): EncodeRgbaInput {
  if (!isCanvasInput(opts)) {
    return { rgba: opts.rgba, width: opts.width, height: opts.height };
  }
  const { canvas } = opts;
  const ctx = canvas.getContext?.('2d');
  if (!isRecord(ctx) || typeof ctx['getImageData'] !== 'function') {
    throw new ImageEngineError(
      'ENCODE_FAILED',
      'Canvas 2D context unavailable for pixel extraction.',
    );
  }
  const imageData = (ctx as Canvas2DReadContextLike).getImageData?.(
    0,
    0,
    canvas.width,
    canvas.height,
  );
  if (!imageData) {
    throw new ImageEngineError(
      'ENCODE_FAILED',
      'Canvas 2D context unavailable for pixel extraction.',
    );
  }
  return {
    rgba: imageData.data,
    width: canvas.width,
    height: canvas.height,
  };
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
    async encode(opts) {
      const quality = clampNumber(Math.round(opts.quality ?? 92), 1, 100);
      let extracted: EncodeRgbaInput | null = null;
      try {
        throwIfAborted(opts.signal);
        extracted = extractRgba(opts);
        const { rgba, width, height } = extracted;
        const rgbaCopy = rgba.slice();
        const raw = await runner.run(
          { format: opts.format, quality, width, height, rgba: rgbaCopy },
          { transfer: [rgbaCopy.buffer], signal: opts.signal },
        );
        if (opts.format === 'webp' && !hasWebpSignature(raw)) {
          throw new ImageEngineError('ENCODE_FAILED', 'WebP encoder did not produce valid WebP.');
        }
        const bytes = stripImageMetadataLossless(raw).bytes;
        const mime = imageFormatToMime(opts.format);
        const blob = new Blob([toExactArrayBuffer(bytes)], { type: mime });
        if (blob.type !== mime) {
          throw new ImageEngineError('ENCODE_FAILED', `Unexpected output MIME type: ${blob.type}`);
        }
        return { blob, bytes, width, height, mime, usedNativeFallback: false };
      } catch (error: unknown) {
        if (error instanceof ImageEngineError) throw error;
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
        const wasmErr = WASM_ERR_RE.test(error instanceof Error ? error.message : '');
        if (wasmErr && opts.allowNativeFallback && opts.format !== 'webp' && extracted) {
          return isCanvasInput(opts)
            ? await encodeCanvasNative(opts.canvas, opts.format, quality, { signal: opts.signal })
            : await encodeRgbaNative(extracted, opts.format, quality, {
                createCanvas: opts.createCanvas,
                signal: opts.signal,
              });
        }
        const label = opts.format.toUpperCase();
        throw new ImageEngineError(
          wasmErr ? 'WASM_UNAVAILABLE' : 'ENCODE_FAILED',
          wasmErr
            ? `Could not load the ${label} WASM encoder (it may need a one-time download while online).`
            : `Failed to encode ${label} image locally.`,
        );
      } finally {
        releaseCanvasIfRequested(opts);
      }
    },
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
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
  return isCanvasInput(opts)
    ? encodeCanvasNative(opts.canvas, opts.format, quality, {
        releaseAfter: opts.releaseAfter,
        signal: opts.signal,
      })
    : encodeRgbaNative(opts, opts.format, quality, {
        createCanvas: opts.createCanvas,
        signal: opts.signal,
      });
}
