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

/**
 * Computes deterministic frame timestamps and GIF centisecond-aligned frame delay
 * for a trimmed clip range, target FPS, and playback speed multiplier.
 */
export function buildFrameSchedule(input: FrameScheduleInput): FrameSchedule {
  const safeStart = Number.isFinite(input.trimStart) ? Math.max(0, input.trimStart) : 0;
  const rawEnd = Number.isFinite(input.trimEnd) ? Math.max(0, input.trimEnd) : safeStart;
  const safeEnd = Math.max(safeStart, rawEnd);
  const fps = Math.max(1, input.fps);
  const speed = Math.max(0.25, input.speed);

  const clipDurationSeconds = safeEnd - safeStart;
  const outputDurationSeconds = clipDurationSeconds / speed;
  const delayMs = Math.max(20, Math.round(100 / fps) * 10);

  if (clipDurationSeconds <= 0.0001) {
    return {
      clipDurationSeconds: 0,
      outputDurationSeconds: 0,
      frameCount: 1,
      delayMs,
      timestamps: [Number(safeStart.toFixed(6))],
    };
  }

  const frameCount = Math.max(1, Math.round(outputDurationSeconds * fps));
  const sourceStepSeconds = speed / fps;
  const timestamps: number[] = [];

  for (let i = 0; i < frameCount; i++) {
    const t = Math.min(safeEnd, safeStart + i * sourceStepSeconds);
    timestamps.push(Number(t.toFixed(6)));
  }

  return {
    clipDurationSeconds,
    outputDurationSeconds,
    frameCount,
    delayMs,
    timestamps,
  };
}

/**
 * Generates evenly spaced inclusive timestamps across a trim range for multi-frame still grabs.
 */
export function buildEvenlySpacedTimestamps(
  trimStart: number,
  trimEnd: number,
  count: number,
): readonly number[] {
  const safeStart = Number.isFinite(trimStart) ? Math.max(0, trimStart) : 0;
  const safeEnd = Math.max(safeStart, Number.isFinite(trimEnd) ? Math.max(0, trimEnd) : safeStart);
  const safeCount = Math.max(1, Math.floor(count));

  if (safeCount === 1 || safeEnd - safeStart <= 0.0001) {
    return [Number(safeStart.toFixed(6))];
  }

  const span = safeEnd - safeStart;
  const result: number[] = [];
  for (let i = 0; i < safeCount; i++) {
    const t = safeStart + (i / (safeCount - 1)) * span;
    result.push(Number(t.toFixed(6)));
  }
  return result;
}

/**
 * Computes aspect-locked GIF dimensions capped at <= 800 px without upscaling small sources.
 */
export function computeGifOutputDimensions(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
): OutputDimensions {
  const safeSourceW = Math.max(1, Math.round(sourceWidth));
  const safeSourceH = Math.max(1, Math.round(sourceHeight));
  const cappedTarget = Math.max(1, Math.min(GIF_MAX_WIDTH_PX, Math.round(targetWidth)));
  const width = Math.min(safeSourceW, cappedTarget);
  const height = Math.max(1, Math.round((width / safeSourceW) * safeSourceH));
  return { width, height };
}

function sanitizeBaseName(originalName: string): string {
  const stripped = originalName.replace(/\.[^/.]+$/, '').trim();
  const normalized = stripped
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return normalized || 'clip';
}

export function buildGifOutputFilename(originalName: string): string {
  return `${sanitizeBaseName(originalName)}.gif`;
}

export function buildFrameFilename(
  originalName: string,
  timestampSeconds: number,
  format: StillFrameFormat,
): string {
  const ext = format === 'jpeg' ? 'jpg' : 'png';
  const safeTime = Math.max(0, Number.isFinite(timestampSeconds) ? timestampSeconds : 0).toFixed(2);
  return `${sanitizeBaseName(originalName)}-frame-${safeTime}s.${ext}`;
}

export function buildFramesZipFilename(originalName: string): string {
  return `${sanitizeBaseName(originalName)}-frames.zip`;
}

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  if (safe < 60) {
    return `${safe.toFixed(2)}s`;
  }
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const remStr = rem < 10 ? `0${rem.toFixed(1)}` : rem.toFixed(1);
  return `${mins}:${remStr}`;
}
