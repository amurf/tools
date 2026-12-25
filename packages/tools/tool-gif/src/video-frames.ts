import { IOS_MAX_CANVAS_PIXELS, toExactArrayBuffer } from '@suite/core';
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

export function releaseVideoElement(video: VideoSourceLike | null): void {
  if (!video) return;
  try {
    video.pause();
  } catch {
    // Ignore pause errors on uninitialized media elements.
  }
  video.removeAttribute('src');
  try {
    video.load();
  } catch {
    // Ignore load errors in non-media environments.
  }
}

function createBrowserVideoCanvas(width: number, height: number): VideoCanvasHandle {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    throw new VideoFrameError('CAPTURE_FAILED', 'Canvas 2D context is unavailable.');
  }

  return {
    getWidth: () => canvas.width,
    getHeight: () => canvas.height,
    drawVideo(video: VideoSourceLike, drawWidth: number, drawHeight: number) {
      if (!(video instanceof HTMLVideoElement)) {
        throw new VideoFrameError('CAPTURE_FAILED', 'Video source is not a valid video element.');
      }
      ctx.drawImage(video, 0, 0, drawWidth, drawHeight);
    },
    getRgba(w: number, h: number) {
      const imageData = ctx.getImageData(0, 0, w, h);
      const copy = new Uint8ClampedArray(imageData.data.byteLength);
      copy.set(imageData.data);
      return copy;
    },
    toBlob(mime: 'image/png' | 'image/jpeg', quality?: number) {
      return new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => {
            if (result) resolve(result);
            else reject(new VideoFrameError('CAPTURE_FAILED', 'Could not encode still frame.'));
          },
          mime,
          mime === 'image/jpeg' ? quality : undefined,
        );
      });
    },
    release() {
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

const DEFAULT_METADATA_TIMEOUT_MS = 15_000;
const DEFAULT_SEEK_TIMEOUT_MS = 5_000;

export interface VideoTimingOptions {
  readonly timeoutMs?: number;
}

/**
 * Loads a local video ObjectURL into a video element and resolves finite duration and dimensions.
 * Handles Chromium MediaRecorder WebM streams whose initial duration reports Infinity.
 */
export async function loadVideoMetadata(
  video: VideoLoadableLike,
  objectUrl: string,
  signal?: AbortSignal,
  options?: VideoTimingOptions,
): Promise<VideoMetadata> {
  if (signal?.aborted) {
    throw new VideoFrameError('CANCELLED', 'Video loading cancelled.');
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_METADATA_TIMEOUT_MS;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const done = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const onLoaded = (): void => {
      done(resolve);
    };
    const onMeta = (): void => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        done(resolve);
      }
    };
    const onError = (): void => {
      done(() =>
        reject(
          new VideoFrameError(
            'UNSUPPORTED_VIDEO',
            'This video format or codec cannot be decoded by your browser (for example, HEVC without hardware support). Try MP4 (H.264) or WebM.',
          ),
        ),
      );
    };
    const onAbort = (): void => {
      done(() => reject(new VideoFrameError('CANCELLED', 'Video loading cancelled.')));
    };

    video.addEventListener('loadeddata', onLoaded);
    video.addEventListener('loadedmetadata', onMeta);
    video.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort);
    timer = setTimeout(() => {
      done(() =>
        reject(
          new VideoFrameError(
            'UNSUPPORTED_VIDEO',
            'Timed out while reading video metadata. Your browser may not support this video format or codec.',
          ),
        ),
      );
    }, timeoutMs);

    video.src = objectUrl;
    video.load();
  });

  // Resolve Infinity duration common in MediaRecorder WebM files
  if (!Number.isFinite(video.duration)) {
    if (signal?.aborted) {
      throw new VideoFrameError('CANCELLED', 'Video loading cancelled.');
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let probeTimer: ReturnType<typeof setTimeout> | null = null;

      const onDurationOrSeek = (): void => {
        if (Number.isFinite(video.duration) && video.duration > 0) {
          done(resolve);
        }
      };
      const onProbeError = (): void => {
        done(() =>
          reject(
            new VideoFrameError(
              'UNSUPPORTED_VIDEO',
              'Could not determine video duration. Your browser may not support this video codec.',
            ),
          ),
        );
      };
      const onProbeAbort = (): void => {
        done(() => reject(new VideoFrameError('CANCELLED', 'Video loading cancelled.')));
      };
      const cleanup = (): void => {
        if (probeTimer !== null) {
          clearTimeout(probeTimer);
          probeTimer = null;
        }
        video.removeEventListener('durationchange', onDurationOrSeek);
        video.removeEventListener('timeupdate', onDurationOrSeek);
        video.removeEventListener('seeked', onDurationOrSeek);
        video.removeEventListener('error', onProbeError);
        signal?.removeEventListener('abort', onProbeAbort);
      };
      const done = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        cleanup();
        fn();
      };

      video.addEventListener('durationchange', onDurationOrSeek);
      video.addEventListener('timeupdate', onDurationOrSeek);
      video.addEventListener('seeked', onDurationOrSeek);
      video.addEventListener('error', onProbeError);
      signal?.addEventListener('abort', onProbeAbort);
      probeTimer = setTimeout(() => {
        done(() =>
          reject(
            new VideoFrameError('UNSUPPORTED_VIDEO', 'Timed out while determining video duration.'),
          ),
        );
      }, timeoutMs);

      try {
        video.currentTime = 1e6;
      } catch {
        onProbeError();
      }
    });

    if (Number.isFinite(video.duration) && video.duration > 0) {
      await seekVideoToTime(video, 0, signal, {
        timeoutMs: Math.min(timeoutMs, DEFAULT_SEEK_TIMEOUT_MS),
      });
    }
  }

  const width = video.videoWidth;
  const height = video.videoHeight;
  const duration = video.duration;

  if (width <= 0 || height <= 0 || !Number.isFinite(duration) || duration <= 0) {
    throw new VideoFrameError(
      'UNSUPPORTED_VIDEO',
      'No playable video track was found in this file. Your browser may not support its video codec.',
    );
  }

  return { duration, width, height };
}

/**
 * Seeks a video element to the requested timestamp and waits for the decoded frame.
 */
export async function seekVideoToTime(
  video: VideoSourceLike,
  timeSeconds: number,
  signal?: AbortSignal,
  options?: VideoTimingOptions,
): Promise<void> {
  if (signal?.aborted) {
    throw new VideoFrameError('CANCELLED', 'Video seek cancelled.');
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_SEEK_TIMEOUT_MS;
  const maxTarget =
    Number.isFinite(video.duration) && video.duration > 0
      ? Math.max(0, video.duration - 0.001)
      : Math.max(0, timeSeconds);
  const clamped = Math.max(0, Math.min(maxTarget, timeSeconds));

  if (Math.abs(video.currentTime - clamped) < 0.0005 && video.readyState >= 2) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const done = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const onSeeked = (): void => done(resolve);
    const onError = (): void =>
      done(() => reject(new VideoFrameError('SEEK_FAILED', 'Failed to seek video frame.')));
    const onAbort = (): void =>
      done(() => reject(new VideoFrameError('CANCELLED', 'Video seek cancelled.')));

    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort);
    timer = setTimeout(() => {
      if (video.readyState >= 2) {
        done(resolve);
      } else {
        done(() =>
          reject(new VideoFrameError('SEEK_FAILED', 'Timed out while seeking video frame.')),
        );
      }
    }, timeoutMs);

    video.currentTime = clamped;
  });
}

/**
 * Sequentially seeks a video across `timestamps` (concurrency = 1), draws each frame onto a single
 * reused target-sized canvas, extracts RGBA bytes, and immediately zeroes the canvas in `finally`.
 */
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
  if (timestamps.length === 0) {
    return [];
  }

  const canvas = (options?.createCanvas ?? createBrowserVideoCanvas)(width, height);

  try {
    const frames: Uint8ClampedArray[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      if (options?.signal?.aborted) {
        throw new VideoFrameError('CANCELLED', 'Frame sampling cancelled.');
      }

      const timestamp = timestamps[i] ?? 0;
      await seekVideoToTime(video, timestamp, options?.signal);

      if (options?.signal?.aborted) {
        throw new VideoFrameError('CANCELLED', 'Frame sampling cancelled.');
      }

      canvas.drawVideo(video, width, height);
      frames.push(canvas.getRgba(width, height));

      const pct = Math.min(100, Math.round(((i + 1) / timestamps.length) * 100));
      options?.onProgress?.(pct);
    }

    return frames;
  } finally {
    canvas.release();
  }
}

/**
 * Captures the current video frame as a clean, zero-EXIF PNG or JPEG Blob,
 * safely clamping dimensions on iOS Safari 16 MP limits and immediately zeroing the canvas.
 */
export async function captureStillFrame(
  video: VideoSourceLike,
  options: {
    readonly format: StillFrameFormat;
    readonly quality?: number;
    readonly isMobile?: boolean;
    readonly createCanvas?: VideoCanvasFactory;
  },
): Promise<StillFrameCapture> {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    throw new VideoFrameError('CAPTURE_FAILED', 'Video dimensions are unavailable.');
  }

  let width = sourceWidth;
  let height = sourceHeight;
  if (options.isMobile && width * height > IOS_MAX_CANVAS_PIXELS) {
    const scale = Math.sqrt(IOS_MAX_CANVAS_PIXELS / (width * height));
    width = Math.max(1, Math.floor(width * scale));
    height = Math.max(1, Math.floor(height * scale));
  }

  const mime: 'image/png' | 'image/jpeg' = options.format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const quality = Math.max(0.1, Math.min(1, (options.quality ?? 90) / 100));

  const canvas = (options.createCanvas ?? createBrowserVideoCanvas)(width, height);

  try {
    canvas.drawVideo(video, width, height);
    const blob = await canvas.toBlob(mime, quality);
    const rawBytes = new Uint8Array(await blob.arrayBuffer());
    const { stripJpegMetadata, stripPngMetadata } = await import('@suite/engine-image');
    const bytes =
      options.format === 'jpeg' ? stripJpegMetadata(rawBytes) : stripPngMetadata(rawBytes);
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

/**
 * Extracts multiple zero-EXIF PNG/JPEG still frames sequentially across the provided timestamps.
 */
export async function extractMultiStillFrames(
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
): Promise<ExtractedMultiFrame[]> {
  const results: ExtractedMultiFrame[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    if (options.signal?.aborted) {
      throw new VideoFrameError('CANCELLED', 'Frame extraction cancelled.');
    }
    const ts = timestamps[i] ?? 0;
    await seekVideoToTime(video, ts, options.signal);
    const frame = await captureStillFrame(video, {
      format: options.format,
      quality: options.quality,
      isMobile: options.isMobile,
      createCanvas: options.createCanvas,
    });
    results.push({
      ...frame,
      timestampSeconds: ts,
      filename: buildFrameFilename(options.originalFilename, ts, options.format),
    });
    const pct = Math.min(100, Math.round(((i + 1) / timestamps.length) * 100));
    options.onProgress?.(pct);
  }
  return results;
}

/**
 * Bundles extracted still frames into an uncompressed/deflated ZIP via lazy `client-zip`.
 */
export async function buildStillFramesZip(
  frames: readonly { readonly filename: string; readonly bytes: Uint8Array }[],
): Promise<Blob> {
  const { downloadZip } = await import('client-zip');
  const response = downloadZip(
    frames.map((frame) => ({
      name: frame.filename,
      input: toExactArrayBuffer(frame.bytes),
    })),
  );
  const buffer = await response.arrayBuffer();
  return new Blob([buffer], { type: 'application/zip' });
}
