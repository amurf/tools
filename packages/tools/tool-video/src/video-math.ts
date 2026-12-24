import { BYTES_PER_MB } from '@suite/core';

export type VideoResolutionPreset = 'original' | '1080p' | '720p' | '480p';
export type VideoSizePreset = 'balanced' | 'discord' | 'email' | 'custom';

export const DISCORD_TARGET_MB = 10;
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

function toEvenDimension(value: number): number {
  const floored = Math.floor(Math.max(2, value));
  return Math.max(2, floored & ~1);
}

function roundToNearestEven(value: number, maxEven: number): number {
  const rounded = Math.max(2, Math.round(value / 2) * 2);
  return Math.min(maxEven, rounded);
}

/**
 * Computes aspect-locked, downscale-only output dimensions guaranteed to be even
 * for H.264/AVC encoder compatibility. Handles both landscape and portrait videos.
 */
export function computeTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  preset: VideoResolutionPreset,
): OutputDimensions {
  const safeSrcW = Math.max(2, Math.round(srcWidth));
  const safeSrcH = Math.max(2, Math.round(srcHeight));

  if (preset === 'original') {
    const evenW = toEvenDimension(safeSrcW);
    const evenH = toEvenDimension(safeSrcH);
    return {
      width: evenW,
      height: evenH,
      wasResized: evenW !== safeSrcW || evenH !== safeSrcH,
    };
  }

  const bounds = RESOLUTION_BOUNDS[preset];
  const isLandscape = safeSrcW >= safeSrcH;
  const maxW = isLandscape ? bounds.long : bounds.short;
  const maxH = isLandscape ? bounds.short : bounds.long;

  const scale = Math.min(1, maxW / safeSrcW, maxH / safeSrcH);
  const rawW = safeSrcW * scale;
  const rawH = safeSrcH * scale;
  const width = roundToNearestEven(rawW, toEvenDimension(Math.min(safeSrcW, maxW)));
  const height = roundToNearestEven(rawH, toEvenDimension(Math.min(safeSrcH, maxH)));

  return {
    width,
    height,
    wasResized: width !== safeSrcW || height !== safeSrcH,
  };
}

function pickAudioBitrateBps(totalAvailableBps: number): number {
  if (totalAvailableBps < 450_000) {
    return 64_000;
  }
  if (totalAvailableBps < 900_000) {
    return 96_000;
  }
  return 128_000;
}

function computeBalancedVideoBitrateBps(width: number, height: number): number {
  const pixels = Math.max(1, width * height);
  // Reference: 1280x720 (921,600 px) -> ~2.5 Mbps; 1920x1080 -> ~5.6 Mbps; 854x480 -> ~1.1 Mbps
  const scaled = Math.round((pixels / (1280 * 720)) * 2_500_000);
  return Math.max(400_000, Math.min(12_000_000, scaled));
}

function resolveTargetMb(preset: VideoSizePreset, customTargetMb?: number): number | null {
  switch (preset) {
    case 'balanced':
      return null;
    case 'discord':
      return DISCORD_TARGET_MB;
    case 'email':
      return EMAIL_TARGET_MB;
    case 'custom': {
      const value = customTargetMb ?? DEFAULT_CUSTOM_TARGET_MB;
      return Number.isFinite(value) && value > 0 ? Math.max(1, value) : DEFAULT_CUSTOM_TARGET_MB;
    }
    default:
      return null;
  }
}

/**
 * Computes safe video & audio bitrates for target-size or balanced compression,
 * reserving container/VBR overhead so target-size exports fit below upload caps.
 */
export function computeBitratePlan(input: BitratePlanInput): BitratePlan {
  const duration = Math.max(MIN_TRIM_DURATION_SEC, input.durationSeconds);
  const audioIncluded = input.hasAudio && !input.muteAudio;

  if (
    input.customVideoBitrateKbps !== undefined &&
    input.customVideoBitrateKbps !== null &&
    Number.isFinite(input.customVideoBitrateKbps) &&
    input.customVideoBitrateKbps > 0
  ) {
    const videoBitrateBps = Math.max(
      MIN_VIDEO_BITRATE_BPS,
      Math.min(MAX_VIDEO_BITRATE_BPS, Math.round(input.customVideoBitrateKbps * 1000)),
    );
    const audioBitrateBps = audioIncluded ? 128_000 : 0;
    const totalBitrateBps = videoBitrateBps + audioBitrateBps;
    const estimatedBytes = Math.round(
      (totalBitrateBps / 8) * duration * (1 + CONTAINER_OVERHEAD_RATIO),
    );
    return {
      totalBitrateBps,
      videoBitrateBps,
      audioBitrateBps,
      estimatedBytes,
      targetBytes: null,
      audioIncluded,
      hitMinimumFloor: videoBitrateBps === MIN_VIDEO_BITRATE_BPS,
    };
  }

  const targetMb = resolveTargetMb(input.preset, input.customTargetMb);
  if (targetMb === null) {
    const videoBitrateBps = computeBalancedVideoBitrateBps(input.width, input.height);
    const audioBitrateBps = audioIncluded ? 128_000 : 0;
    const totalBitrateBps = videoBitrateBps + audioBitrateBps;
    const estimatedBytes = Math.round(
      (totalBitrateBps / 8) * duration * (1 + CONTAINER_OVERHEAD_RATIO),
    );
    return {
      totalBitrateBps,
      videoBitrateBps,
      audioBitrateBps,
      estimatedBytes,
      targetBytes: null,
      audioIncluded,
      hitMinimumFloor: false,
    };
  }

  const targetBytes = Math.round(targetMb * BYTES_PER_MB);
  const usableBytes = targetBytes * (1 - CONTAINER_OVERHEAD_RATIO);
  const totalBudgetBps = Math.floor((usableBytes * 8) / duration);
  const audioBitrateBps = audioIncluded ? pickAudioBitrateBps(totalBudgetBps) : 0;
  const rawVideoBps = totalBudgetBps - audioBitrateBps;
  const hitMinimumFloor = rawVideoBps < MIN_VIDEO_BITRATE_BPS;
  const videoBitrateBps = Math.max(
    MIN_VIDEO_BITRATE_BPS,
    Math.min(MAX_VIDEO_BITRATE_BPS, rawVideoBps),
  );
  const totalBitrateBps = videoBitrateBps + audioBitrateBps;
  const estimatedBytes = Math.round(
    (totalBitrateBps / 8) * duration * (1 + CONTAINER_OVERHEAD_RATIO / 2),
  );

  return {
    totalBitrateBps,
    videoBitrateBps,
    audioBitrateBps,
    estimatedBytes,
    targetBytes,
    audioIncluded,
    hitMinimumFloor,
  };
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Clamps trim start/end to [0, duration] at 0.1s precision with a guaranteed minimum span.
 */
export function clampTrimRange(
  start: number,
  end: number,
  duration: number,
  minGap = MIN_TRIM_DURATION_SEC,
): TrimRange {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { start: 0, end: 0 };
  }
  if (duration <= minGap) {
    return { start: 0, end: duration };
  }

  const clampedEnd = Math.min(
    duration,
    Math.max(0, Number.isFinite(end) ? roundTenth(end) : duration),
  );
  let clampedStart = Math.min(
    duration,
    Math.max(0, Number.isFinite(start) ? roundTenth(start) : 0),
  );

  if (clampedEnd - clampedStart < minGap) {
    if (clampedEnd >= minGap) {
      clampedStart = roundTenth(Math.max(0, clampedEnd - minGap));
      return { start: clampedStart, end: clampedEnd };
    }
    return { start: 0, end: roundTenth(Math.min(duration, minGap)) };
  }

  return { start: clampedStart, end: clampedEnd };
}

export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalTenths = Math.round(safe * 10);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const secs = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const mins = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  const secStr = String(secs).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${secStr}.${tenths}`;
  }
  return `${mins}:${secStr}.${tenths}`;
}

export function buildOutputFileName(
  sourceName: string,
  options: { readonly isTrimmed: boolean },
): string {
  const trimmed = sourceName.trim();
  const base = trimmed
    .replace(/\.[^.]+$/, '')
    .replace(/[/\\:*?"<>|]/g, '-')
    .trim();
  const stem = base || 'video';
  const suffix = options.isTrimmed ? 'trimmed' : 'compressed';
  return `${stem}-${suffix}.mp4`;
}

export function formatSavingsDelta(inputBytes: number, outputBytes: number): string {
  if (!Number.isFinite(inputBytes) || inputBytes <= 0) {
    return '0.0%';
  }
  const deltaPct = ((outputBytes - inputBytes) / inputBytes) * 100;
  const sign = deltaPct > 0 ? '+' : '';
  return `${sign}${deltaPct.toFixed(1)}%`;
}
