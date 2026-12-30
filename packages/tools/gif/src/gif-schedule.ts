import { clampNumber, formatClockTime, sanitizeFileStem } from '@tools/core';

export type GifTargetWidth = 320 | 480 | 640 | 800;
export type GifFps = 5 | 8 | 10 | 12 | 15;
export type GifPaletteSize = 64 | 128 | 256;
export type GifPlaybackSpeed = 0.5 | 1 | 1.5 | 2;
export type StillFrameFormat = 'png' | 'jpeg';

export const GIF_MAX_WIDTH_PX = 800;
export const GIF_TARGET_WIDTH_OPTIONS: readonly GifTargetWidth[] = [320, 480, 640, 800];
export const GIF_FPS_OPTIONS: readonly GifFps[] = [5, 8, 10, 12, 15];
export const GIF_PALETTE_OPTIONS: readonly GifPaletteSize[] = [64, 128, 256];
export const GIF_SPEED_OPTIONS: readonly GifPlaybackSpeed[] = [0.5, 1, 1.5, 2];

export interface FrameScheduleInput {
  readonly trimStart: number;
  readonly trimEnd: number;
  readonly fps: GifFps;
  readonly speed: GifPlaybackSpeed;
}
export interface FrameSchedule {
  readonly clipDurationSeconds: number;
  readonly outputDurationSeconds: number;
  readonly frameCount: number;
  readonly delayMs: number;
  readonly timestamps: readonly number[];
}
export interface OutputDimensions {
  readonly width: number;
  readonly height: number;
}

const safePos = (v: number, fallback = 0): number =>
  Number.isFinite(v) ? Math.max(0, v) : fallback;
const round6 = (v: number): number => Number(v.toFixed(6));

export function buildFrameSchedule(input: FrameScheduleInput): FrameSchedule {
  const start = safePos(input.trimStart);
  const end = Math.max(start, safePos(input.trimEnd, start));
  const fps = Math.max(1, input.fps);
  const speed = Math.max(0.25, input.speed);
  const clipDurationSeconds = end - start;
  const delayMs = Math.max(20, Math.round(100 / fps) * 10);
  if (clipDurationSeconds <= 0.0001) {
    return {
      clipDurationSeconds: 0,
      outputDurationSeconds: 0,
      frameCount: 1,
      delayMs,
      timestamps: [round6(start)],
    };
  }
  const outputDurationSeconds = clipDurationSeconds / speed;
  const frameCount = Math.max(1, Math.round(outputDurationSeconds * fps));
  return {
    clipDurationSeconds,
    outputDurationSeconds,
    frameCount,
    delayMs,
    timestamps: Array.from({ length: frameCount }, (_, i) =>
      round6(Math.min(end, start + (i * speed) / fps)),
    ),
  };
}

export function buildEvenlySpacedTimestamps(
  trimStart: number,
  trimEnd: number,
  count: number,
): readonly number[] {
  const start = safePos(trimStart);
  const span = Math.max(start, safePos(trimEnd, start)) - start;
  const n = Math.max(1, Math.floor(count));
  if (n === 1 || span <= 0.0001) return [round6(start)];
  return Array.from({ length: n }, (_, i) => round6(start + (i / (n - 1)) * span));
}

export function computeGifOutputDimensions(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
): OutputDimensions {
  const sw = Math.max(1, Math.round(sourceWidth));
  const sh = Math.max(1, Math.round(sourceHeight));
  const width = Math.min(sw, clampNumber(Math.round(targetWidth), 1, GIF_MAX_WIDTH_PX));
  return { width, height: Math.max(1, Math.round((width / sw) * sh)) };
}

export const buildGifOutputFilename = (originalName: string): string =>
  `${sanitizeFileStem(originalName, 'clip')}.gif`;
export const buildFrameFilename = (
  originalName: string,
  timestampSeconds: number,
  format: StillFrameFormat,
): string =>
  `${sanitizeFileStem(originalName, 'clip')}-frame-${safePos(timestampSeconds).toFixed(2)}s.${format === 'jpeg' ? 'jpg' : 'png'}`;
export const buildFramesZipFilename = (originalName: string): string =>
  `${sanitizeFileStem(originalName, 'clip')}-frames.zip`;
export const formatTimestamp = (seconds: number): string => {
  const s = safePos(seconds);
  return s < 60 ? `${s.toFixed(2)}s` : formatClockTime(s, 1);
};
