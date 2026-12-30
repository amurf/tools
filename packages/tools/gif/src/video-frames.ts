import {
  buildSafeZipBlob,
  canvasToBlob,
  clampNumber,
  IOS_MAX_CANVAS_PIXELS,
  releaseCanvas,
  toExactArrayBuffer,
} from '@tools/core';
import { buildFrameFilename, type StillFrameFormat } from './gif-schedule.ts';

export interface VideoSourceLike {
  readonly duration: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
  readonly readyState: number;
  currentTime: number;
  pause(): void;
  load(): void;
  removeAttribute(qualifiedName: string): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}
export interface VideoLoadableLike extends VideoSourceLike {
  muted: boolean;
  playsInline: boolean;
  preload: string;
  src: string;
}
export interface VideoCanvasHandle {
  readonly getWidth: () => number;
  readonly getHeight: () => number;
  readonly drawVideo: (video: VideoSourceLike, width: number, height: number) => void;
  readonly getRgba: (width: number, height: number) => Uint8ClampedArray;
  readonly toBlob: (mime: 'image/png' | 'image/jpeg', quality?: number) => Promise<Blob>;
  readonly release: () => void;
}
export type VideoCanvasFactory = (width: number, height: number) => VideoCanvasHandle;
export interface VideoMetadata {
  readonly duration: number;
  readonly width: number;
  readonly height: number;
}
export interface StillFrameCapture {
  readonly timestampSeconds: number;
  readonly width: number;
  readonly height: number;
  readonly mime: 'image/png' | 'image/jpeg';
  readonly blob: Blob;
  readonly bytes: Uint8Array;
}
export interface ExtractedMultiFrame extends StillFrameCapture {
  readonly filename: string;
}
export interface VideoTimingOptions {
  readonly timeoutMs?: number;
}

export class VideoFrameError extends Error {
  readonly code: 'UNSUPPORTED_VIDEO' | 'CANCELLED' | 'SEEK_FAILED' | 'CAPTURE_FAILED';
  constructor(
    code: 'UNSUPPORTED_VIDEO' | 'CANCELLED' | 'SEEK_FAILED' | 'CAPTURE_FAILED',
    message: string,
  ) {
    super(message);
    this.name = 'VideoFrameError';
    this.code = code;
  }
}

const DEFAULT_METADATA_TIMEOUT_MS = 15_000;
const DEFAULT_SEEK_TIMEOUT_MS = 5_000;

export function releaseVideoElement(video: VideoSourceLike | null): void {
  if (!video) return;
  try {
    video.pause();
  } catch {}
  video.removeAttribute('src');
  try {
    video.load();
  } catch {}
}

function createBrowserVideoCanvas(width: number, height: number): VideoCanvasHandle {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    releaseCanvas(canvas);
    throw new VideoFrameError('CAPTURE_FAILED', 'Canvas 2D context is unavailable.');
  }
  return {
    getWidth: () => canvas.width,
    getHeight: () => canvas.height,
    drawVideo(video, w, h) {
      if (!(video instanceof HTMLVideoElement)) {
        throw new VideoFrameError('CAPTURE_FAILED', 'Video source is not a valid video element.');
      }
      ctx.drawImage(video, 0, 0, w, h);
    },
    getRgba: (w, h) => new Uint8ClampedArray(ctx.getImageData(0, 0, w, h).data),
    async toBlob(mime, quality) {
      const blob = await canvasToBlob(canvas, mime, mime === 'image/jpeg' ? quality : undefined);
      if (!blob) throw new VideoFrameError('CAPTURE_FAILED', 'Could not encode still frame.');
      return blob;
    },
    release: () => releaseCanvas(canvas),
  };
}

function waitForVideo(
  video: VideoSourceLike,
  listeners: readonly (readonly [string, () => boolean])[],
  opts: {
    readonly ms: number;
    readonly code?: 'UNSUPPORTED_VIDEO' | 'SEEK_FAILED';
    readonly msg: string;
    readonly timeoutMsg: string;
    readonly abortMsg?: string;
    readonly resolveOnTimeout?: () => boolean;
    readonly run: () => void;
    readonly signal?: AbortSignal;
  },
): Promise<void> {
  const abortMsg = opts.abortMsg ?? 'Video loading cancelled.';
  const code = opts.code ?? 'UNSUPPORTED_VIDEO';
  if (opts.signal?.aborted) return Promise.reject(new VideoFrameError('CANCELLED', abortMsg));
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const bound: [string, () => void][] = [];
    const done = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      for (const [t, cb] of bound) video.removeEventListener(t, cb);
      opts.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onError = (): void => done(() => reject(new VideoFrameError(code, opts.msg)));
    const onAbort = (): void => done(() => reject(new VideoFrameError('CANCELLED', abortMsg)));
    for (const [t, pred] of listeners) {
      const cb = (): void => {
        if (pred()) done(resolve);
      };
      bound.push([t, cb]);
      video.addEventListener(t, cb);
    }
    bound.push(['error', onError]);
    video.addEventListener('error', onError);
    opts.signal?.addEventListener('abort', onAbort);
    timer = setTimeout(
      () =>
        opts.resolveOnTimeout?.()
          ? done(resolve)
          : done(() => reject(new VideoFrameError(code, opts.timeoutMsg))),
      opts.ms,
    );
    try {
      opts.run();
    } catch {
      onError();
    }
  });
}

export async function loadVideoMetadata(
  video: VideoLoadableLike,
  objectUrl: string,
  signal?: AbortSignal,
  options?: VideoTimingOptions,
): Promise<VideoMetadata> {
  const ms = options?.timeoutMs ?? DEFAULT_METADATA_TIMEOUT_MS;
  Object.assign(video, { muted: true, playsInline: true, preload: 'auto' });

  await waitForVideo(
    video,
    [
      ['loadeddata', () => true],
      ['loadedmetadata', () => video.videoWidth > 0 && video.videoHeight > 0],
    ],
    {
      ms,
      msg: 'This video format or codec cannot be decoded by your browser (for example, HEVC without hardware support). Try MP4 (H.264) or WebM.',
      timeoutMsg:
        'Timed out while reading video metadata. Your browser may not support this video format or codec.',
      run: () => {
        video.src = objectUrl;
        video.load();
      },
      signal,
    },
  );

  if (!Number.isFinite(video.duration)) {
    const finite = (): boolean => Number.isFinite(video.duration) && video.duration > 0;
    await waitForVideo(
      video,
      [
        ['durationchange', finite],
        ['timeupdate', finite],
        ['seeked', finite],
      ],
      {
        ms,
        msg: 'Could not determine video duration. Your browser may not support this video codec.',
        timeoutMsg: 'Timed out while determining video duration.',
        run: () => (video.currentTime = 1e6),
        signal,
      },
    );
    if (finite()) {
      await seekVideoToTime(video, 0, signal, { timeoutMs: Math.min(ms, DEFAULT_SEEK_TIMEOUT_MS) });
    }
  }

  const { videoWidth: width, videoHeight: height, duration } = video;
  if (width <= 0 || height <= 0 || !Number.isFinite(duration) || duration <= 0) {
    throw new VideoFrameError(
      'UNSUPPORTED_VIDEO',
      'No playable video track was found in this file. Your browser may not support its video codec.',
    );
  }
  return { duration, width, height };
}

export async function seekVideoToTime(
  video: VideoSourceLike,
  timeSeconds: number,
  signal?: AbortSignal,
  options?: VideoTimingOptions,
): Promise<void> {
  if (signal?.aborted) throw new VideoFrameError('CANCELLED', 'Video seek cancelled.');
  const maxTarget =
    Number.isFinite(video.duration) && video.duration > 0
      ? Math.max(0, video.duration - 0.001)
      : Math.max(0, timeSeconds);
  const clamped = clampNumber(timeSeconds, 0, maxTarget);
  if (Math.abs(video.currentTime - clamped) < 0.0005 && video.readyState >= 2) return;

  await waitForVideo(video, [['seeked', () => true]], {
    ms: options?.timeoutMs ?? DEFAULT_SEEK_TIMEOUT_MS,
    code: 'SEEK_FAILED',
    msg: 'Failed to seek video frame.',
    timeoutMsg: 'Timed out while seeking video frame.',
    abortMsg: 'Video seek cancelled.',
    resolveOnTimeout: () => video.readyState >= 2,
    run: () => (video.currentTime = clamped),
    signal,
  });
}

async function seekEachTimestamp<T>(
  video: VideoSourceLike,
  timestamps: readonly number[],
  cancelMsg: string,
  capture: (ts: number) => Promise<T> | T,
  signal?: AbortSignal,
  onProgress?: (progress: number) => void,
): Promise<T[]> {
  const results: T[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    if (signal?.aborted) throw new VideoFrameError('CANCELLED', cancelMsg);
    const ts = timestamps[i] ?? 0;
    await seekVideoToTime(video, ts, signal);
    if (signal?.aborted) throw new VideoFrameError('CANCELLED', cancelMsg);
    results.push(await capture(ts));
    onProgress?.(Math.min(100, Math.round(((i + 1) / timestamps.length) * 100)));
  }
  return results;
}

export async function sampleVideoFramesRgba(
  video: VideoSourceLike,
  timestamps: readonly number[],
  width: number,
  height: number,
  options?: {
    readonly signal?: AbortSignal;
    readonly onProgress?: (progress: number) => void;
    readonly createCanvas?: VideoCanvasFactory;
  },
): Promise<Uint8ClampedArray[]> {
  if (timestamps.length === 0) return [];
  const canvas = (options?.createCanvas ?? createBrowserVideoCanvas)(width, height);
  try {
    return await seekEachTimestamp(
      video,
      timestamps,
      'Frame sampling cancelled.',
      () => {
        canvas.drawVideo(video, width, height);
        return canvas.getRgba(width, height);
      },
      options?.signal,
      options?.onProgress,
    );
  } finally {
    canvas.release();
  }
}

export async function captureStillFrame(
  video: VideoSourceLike,
  options: {
    readonly format: StillFrameFormat;
    readonly quality?: number;
    readonly isMobile?: boolean;
    readonly createCanvas?: VideoCanvasFactory;
  },
): Promise<StillFrameCapture> {
  let { videoWidth: width, videoHeight: height } = video;
  if (width <= 0 || height <= 0) {
    throw new VideoFrameError('CAPTURE_FAILED', 'Video dimensions are unavailable.');
  }
  if (options.isMobile && width * height > IOS_MAX_CANVAS_PIXELS) {
    const scale = Math.sqrt(IOS_MAX_CANVAS_PIXELS / (width * height));
    width = Math.max(1, Math.floor(width * scale));
    height = Math.max(1, Math.floor(height * scale));
  }
  const mime: 'image/png' | 'image/jpeg' = options.format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const canvas = (options.createCanvas ?? createBrowserVideoCanvas)(width, height);
  try {
    canvas.drawVideo(video, width, height);
    const raw = new Uint8Array(
      await (
        await canvas.toBlob(mime, clampNumber((options.quality ?? 90) / 100, 0.1, 1))
      ).arrayBuffer(),
    );
    const { stripJpegMetadata, stripPngMetadata } = await import('@tools/engine-image');
    const bytes = options.format === 'jpeg' ? stripJpegMetadata(raw) : stripPngMetadata(raw);
    return {
      timestampSeconds: video.currentTime,
      width,
      height,
      mime,
      blob: new Blob([toExactArrayBuffer(bytes)], { type: mime }),
      bytes,
    };
  } finally {
    canvas.release();
  }
}

export const extractMultiStillFrames = (
  video: VideoSourceLike,
  timestamps: readonly number[],
  options: {
    readonly format: StillFrameFormat;
    readonly quality?: number;
    readonly originalFilename: string;
    readonly isMobile?: boolean;
    readonly signal?: AbortSignal;
    readonly onProgress?: (progress: number) => void;
    readonly createCanvas?: VideoCanvasFactory;
  },
): Promise<ExtractedMultiFrame[]> =>
  seekEachTimestamp(
    video,
    timestamps,
    'Frame extraction cancelled.',
    async (ts) => ({
      ...(await captureStillFrame(video, options)),
      timestampSeconds: ts,
      filename: buildFrameFilename(options.originalFilename, ts, options.format),
    }),
    options.signal,
    options.onProgress,
  );

export async function buildStillFramesZip(
  frames: readonly { readonly filename: string; readonly bytes: Uint8Array }[],
): Promise<Blob> {
  const zipBlob = await buildSafeZipBlob(
    frames.map((f) => ({ name: f.filename, input: toExactArrayBuffer(f.bytes) })),
  );
  const buffer = await zipBlob.arrayBuffer();
  return new Blob([buffer], { type: 'application/zip' });
}
