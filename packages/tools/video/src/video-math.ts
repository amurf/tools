import { BYTES_PER_MB, clampNumber, stripFileExtension } from '@tools/core';

export type VideoResolutionPreset = 'original' | '1080p' | '720p' | '480p';
export type VideoSizePreset = 'balanced' | 'discord' | 'email' | 'custom';

export const DISCORD_TARGET_MB = 8;
export const EMAIL_TARGET_MB = 25;
export const DEFAULT_CUSTOM_TARGET_MB = 8;
export const MIN_TRIM_DURATION_SEC = 0.1;
export const MIN_VIDEO_BITRATE_BPS = 150_000;
export const MAX_VIDEO_BITRATE_BPS = 25_000_000;
export const CONTAINER_OVERHEAD_RATIO = 0.06;

const RESOLUTION_BOUNDS: Readonly<
  Record<
    Exclude<VideoResolutionPreset, 'original'>,
    { readonly long: number; readonly short: number }
  >
> = {
  '1080p': { long: 1920, short: 1080 },
  '720p': { long: 1280, short: 720 },
  '480p': { long: 854, short: 480 },
};

export interface OutputDimensions {
  readonly width: number;
  readonly height: number;
  readonly wasResized: boolean;
}

export interface TrimRange {
  readonly start: number;
  readonly end: number;
}

export interface BitratePlanInput {
  readonly preset: VideoSizePreset;
  readonly durationSeconds: number;
  readonly width: number;
  readonly height: number;
  readonly hasAudio: boolean;
  readonly muteAudio: boolean;
  readonly customTargetMb?: number;
  readonly customVideoBitrateKbps?: number | null;
}

export interface BitratePlan {
  readonly totalBitrateBps: number;
  readonly videoBitrateBps: number;
  readonly audioBitrateBps: number;
  readonly estimatedBytes: number;
  readonly targetBytes: number | null;
  readonly audioIncluded: boolean;
  readonly hitMinimumFloor: boolean;
}

const toEven = (value: number): number => Math.max(2, Math.floor(Math.max(2, value)) & ~1);
const roundEven = (value: number, maxEven: number): number =>
  Math.min(maxEven, Math.max(2, Math.round(value / 2) * 2));
const roundTenth = (value: number): number => Math.round(value * 10) / 10;

export function computeTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  preset: VideoResolutionPreset,
): OutputDimensions {
  const safeW = Math.max(2, Math.round(srcWidth));
  const safeH = Math.max(2, Math.round(srcHeight));
  if (preset === 'original') {
    const width = toEven(safeW);
    const height = toEven(safeH);
    return { width, height, wasResized: width !== safeW || height !== safeH };
  }

  const bounds = RESOLUTION_BOUNDS[preset];
  const [maxW, maxH] = safeW >= safeH ? [bounds.long, bounds.short] : [bounds.short, bounds.long];
  const scale = Math.min(1, maxW / safeW, maxH / safeH);
  const width = roundEven(safeW * scale, toEven(Math.min(safeW, maxW)));
  const height = roundEven(safeH * scale, toEven(Math.min(safeH, maxH)));
  return { width, height, wasResized: width !== safeW || height !== safeH };
}

function resolveTargetMb(preset: VideoSizePreset, customTargetMb?: number): number | null {
  if (preset === 'discord') return DISCORD_TARGET_MB;
  if (preset === 'email') return EMAIL_TARGET_MB;
  if (preset !== 'custom') return null;
  const val = customTargetMb ?? DEFAULT_CUSTOM_TARGET_MB;
  return Number.isFinite(val) && val > 0 ? Math.max(1, val) : DEFAULT_CUSTOM_TARGET_MB;
}

export function computeBitratePlan(input: BitratePlanInput): BitratePlan {
  const duration = Math.max(MIN_TRIM_DURATION_SEC, input.durationSeconds);
  const audioIncluded = input.hasAudio && !input.muteAudio;
  const customKbps = input.customVideoBitrateKbps;

  let videoBitrateBps: number;
  let audioBitrateBps: number;
  let targetBytes: number | null = null;
  let hitMinimumFloor = false;
  let overhead = CONTAINER_OVERHEAD_RATIO;

  if (
    customKbps !== undefined &&
    customKbps !== null &&
    Number.isFinite(customKbps) &&
    customKbps > 0
  ) {
    videoBitrateBps = clampNumber(
      Math.round(customKbps * 1000),
      MIN_VIDEO_BITRATE_BPS,
      MAX_VIDEO_BITRATE_BPS,
    );
    audioBitrateBps = audioIncluded ? 128_000 : 0;
    hitMinimumFloor = videoBitrateBps === MIN_VIDEO_BITRATE_BPS;
  } else {
    const targetMb = resolveTargetMb(input.preset, input.customTargetMb);
    if (targetMb === null) {
      const scaled = Math.round(
        (Math.max(1, input.width * input.height) / (1280 * 720)) * 2_500_000,
      );
      videoBitrateBps = clampNumber(scaled, 400_000, 12_000_000);
      audioBitrateBps = audioIncluded ? 128_000 : 0;
    } else {
      targetBytes = Math.round(targetMb * BYTES_PER_MB);
      const totalBudgetBps = Math.floor(
        (targetBytes * (1 - CONTAINER_OVERHEAD_RATIO) * 8) / duration,
      );
      audioBitrateBps = !audioIncluded
        ? 0
        : totalBudgetBps < 450_000
          ? 64_000
          : totalBudgetBps < 900_000
            ? 96_000
            : 128_000;
      const rawVideoBps = totalBudgetBps - audioBitrateBps;
      hitMinimumFloor = rawVideoBps < MIN_VIDEO_BITRATE_BPS;
      videoBitrateBps = clampNumber(rawVideoBps, MIN_VIDEO_BITRATE_BPS, MAX_VIDEO_BITRATE_BPS);
      overhead = CONTAINER_OVERHEAD_RATIO / 2;
    }
  }

  const totalBitrateBps = videoBitrateBps + audioBitrateBps;
  return {
    totalBitrateBps,
    videoBitrateBps,
    audioBitrateBps,
    estimatedBytes: Math.round((totalBitrateBps / 8) * duration * (1 + overhead)),
    targetBytes,
    audioIncluded,
    hitMinimumFloor,
  };
}

export function clampTrimRange(
  start: number,
  end: number,
  duration: number,
  minGap = MIN_TRIM_DURATION_SEC,
): TrimRange {
  if (!Number.isFinite(duration) || duration <= 0) return { start: 0, end: 0 };
  if (duration <= minGap) return { start: 0, end: duration };

  const clampedEnd = clampNumber(Number.isFinite(end) ? roundTenth(end) : duration, 0, duration);
  const clampedStart = clampNumber(Number.isFinite(start) ? roundTenth(start) : 0, 0, duration);
  if (clampedEnd - clampedStart >= minGap) return { start: clampedStart, end: clampedEnd };
  return clampedEnd >= minGap
    ? { start: roundTenth(Math.max(0, clampedEnd - minGap)), end: clampedEnd }
    : { start: 0, end: roundTenth(Math.min(duration, minGap)) };
}

export function formatTimecode(seconds: number): string {
  const totalTenths = Math.round((Number.isFinite(seconds) && seconds > 0 ? seconds : 0) * 10);
  const totalSeconds = Math.floor(totalTenths / 10);
  const secs = String(totalSeconds % 60).padStart(2, '0');
  const totalMinutes = Math.floor(totalSeconds / 60);
  const mins = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  return hours > 0
    ? `${hours}:${String(mins).padStart(2, '0')}:${secs}.${totalTenths % 10}`
    : `${mins}:${secs}.${totalTenths % 10}`;
}

export function buildOutputFileName(
  sourceName: string,
  options: { readonly isTrimmed: boolean },
): string {
  const stem =
    stripFileExtension(sourceName.trim())
      .replace(/[/\\:*?"<>|]/g, '-')
      .trim() || 'video';
  return `${stem}-${options.isTrimmed ? 'trimmed' : 'compressed'}.mp4`;
}

export function formatSavingsDelta(inputBytes: number, outputBytes: number): string {
  if (!Number.isFinite(inputBytes) || inputBytes <= 0) return '0.0%';
  const deltaPct = ((outputBytes - inputBytes) / inputBytes) * 100;
  return `${deltaPct > 0 ? '+' : ''}${deltaPct.toFixed(1)}%`;
}
