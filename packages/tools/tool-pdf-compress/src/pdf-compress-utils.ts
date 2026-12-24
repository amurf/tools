import { BYTES_PER_MB } from '@suite/core';

export type CompressionMode = 'lossless' | 'balanced' | 'smallest';
export type TargetSizePreset = 'none' | '1mb' | '2mb' | '5mb' | '10mb';

export interface CompressionSettings {
  readonly mode: CompressionMode;
  readonly dpi: number;
  readonly jpegQuality: number;
  readonly grayscale: boolean;
  readonly stripMetadata: boolean;
  readonly targetPreset: TargetSizePreset;
  readonly keepLargerOutput: boolean;
}

export interface ImagePassConfig {
  readonly dpi: number;
  readonly jpegQuality: number;
  readonly grayscale: boolean;
}

export interface CompressionTelemetry {
  readonly originalBytes: number;
  readonly candidateBytes: number;
  readonly finalBytes: number;
  readonly savedBytes: number;
  readonly percentChange: number;
  readonly percentLabel: string;
  readonly wasAlreadyOptimal: boolean;
  readonly keptOriginal: boolean;
  readonly meetsTarget: boolean | null;
}

export interface DownsampledDimensions {
  readonly width: number;
  readonly height: number;
  readonly wasDownscaled: boolean;
}

const TARGET_PRESET_BYTES: Readonly<Record<TargetSizePreset, number | null>> = {
  none: null,
  '1mb': 1 * BYTES_PER_MB,
  '2mb': 2 * BYTES_PER_MB,
  '5mb': 5 * BYTES_PER_MB,
  '10mb': 10 * BYTES_PER_MB,
};

const MODE_DEFAULTS: Readonly<Record<CompressionMode, CompressionSettings>> = {
  lossless: {
    mode: 'lossless',
    dpi: 150,
    jpegQuality: 78,
    grayscale: false,
    stripMetadata: true,
    targetPreset: 'none',
    keepLargerOutput: false,
  },
  balanced: {
    mode: 'balanced',
    dpi: 150,
    jpegQuality: 78,
    grayscale: false,
    stripMetadata: true,
    targetPreset: 'none',
    keepLargerOutput: false,
  },
  smallest: {
    mode: 'smallest',
    dpi: 110,
    jpegQuality: 58,
    grayscale: false,
    stripMetadata: true,
    targetPreset: 'none',
    keepLargerOutput: false,
  },
};

export function getDefaultModeSettings(mode: CompressionMode): CompressionSettings {
  return { ...MODE_DEFAULTS[mode] };
}

export function getTargetSizeBytes(preset: TargetSizePreset): number | null {
  return TARGET_PRESET_BYTES[preset];
}

export function buildTargetCompressionLadder(
  settings: CompressionSettings,
): readonly ImagePassConfig[] {
  const baseDpi = Math.max(72, Math.min(300, Math.round(settings.dpi)));
  const baseQuality = Math.max(30, Math.min(95, Math.round(settings.jpegQuality)));
  const first: ImagePassConfig = {
    dpi: baseDpi,
    jpegQuality: baseQuality,
    grayscale: settings.grayscale,
  };

  if (settings.targetPreset === 'none') {
    return [first];
  }

  const ladder: ImagePassConfig[] = [first];
  const stepTwo: ImagePassConfig = {
    dpi: Math.max(96, Math.min(baseDpi - 25, Math.round(baseDpi * 0.78))),
    jpegQuality: Math.max(42, baseQuality - 16),
    grayscale: settings.grayscale,
  };
  if (stepTwo.dpi < first.dpi || stepTwo.jpegQuality < first.jpegQuality) {
    ladder.push(stepTwo);
  }

  const prev = ladder[ladder.length - 1] ?? first;
  const stepThree: ImagePassConfig = {
    dpi: Math.max(72, Math.min(prev.dpi - 20, 96)),
    jpegQuality: Math.max(35, prev.jpegQuality - 14),
    grayscale: settings.grayscale,
  };
  if (stepThree.dpi < prev.dpi || stepThree.jpegQuality < prev.jpegQuality) {
    ladder.push(stepThree);
  }

  return ladder;
}

export function computeCompressionTelemetry(
  originalBytes: number,
  candidateBytes: number,
  options: { readonly targetBytes?: number | null; readonly keepLargerOutput?: boolean } = {},
): CompressionTelemetry {
  const safeOriginal = Math.max(0, originalBytes);
  const safeCandidate = Math.max(0, candidateBytes);
  const keepLarger = options.keepLargerOutput ?? false;
  const targetBytes = options.targetBytes ?? null;

  const wasAlreadyOptimal = safeCandidate >= safeOriginal;
  const keptOriginal = wasAlreadyOptimal && !keepLarger;
  const finalBytes = keptOriginal ? safeOriginal : safeCandidate;
  const savedBytes = safeOriginal - finalBytes;

  const percentChange = safeOriginal > 0 ? ((finalBytes - safeOriginal) / safeOriginal) * 100 : 0;
  const roundedPercent = Math.abs(percentChange) < 0.05 ? 0 : percentChange;
  const sign = roundedPercent > 0 ? '+' : '';
  const percentLabel = `${sign}${roundedPercent.toFixed(1)}%`;

  const meetsTarget = targetBytes !== null ? finalBytes <= targetBytes : null;

  return {
    originalBytes: safeOriginal,
    candidateBytes: safeCandidate,
    finalBytes,
    savedBytes,
    percentChange,
    percentLabel,
    wasAlreadyOptimal,
    keptOriginal,
    meetsTarget,
  };
}

export function computeDownsampledImageDimensions(
  naturalWidth: number,
  naturalHeight: number,
  pageWidthPt: number,
  pageHeightPt: number,
  targetDpi: number,
): DownsampledDimensions {
  const safeW = Math.max(1, Math.round(naturalWidth));
  const safeH = Math.max(1, Math.round(naturalHeight));
  const safePageW = pageWidthPt > 0 ? pageWidthPt : 612;
  const safePageH = pageHeightPt > 0 ? pageHeightPt : 792;
  const safeDpi = Math.max(72, Math.min(300, targetDpi));

  const maxLongEdgePx = Math.max(1, Math.round((Math.max(safePageW, safePageH) / 72) * safeDpi));
  const maxShortEdgePx = Math.max(1, Math.round((Math.min(safePageW, safePageH) / 72) * safeDpi));

  const imgLong = Math.max(safeW, safeH);
  const imgShort = Math.min(safeW, safeH);
  const scale = Math.min(1, maxLongEdgePx / imgLong, maxShortEdgePx / imgShort);

  if (scale >= 0.99) {
    return { width: safeW, height: safeH, wasDownscaled: false };
  }

  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    wasDownscaled: true,
  };
}

export function buildCompressedPdfName(originalName: string): string {
  const trimmed = originalName.trim() || 'document';
  const stem = trimmed.replace(/\.pdf$/i, '').trim() || 'document';
  return `${stem}-compressed.pdf`;
}

export function makeUniquePdfZipNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((rawName) => {
    const clean = rawName.trim() || 'document-compressed.pdf';
    const lower = clean.toLowerCase();
    const count = seen.get(lower) ?? 0;
    seen.set(lower, count + 1);
    if (count === 0) {
      return clean;
    }
    const dot = clean.lastIndexOf('.');
    const stem = dot > 0 ? clean.slice(0, dot) : clean;
    const ext = dot > 0 ? clean.slice(dot) : '';
    return `${stem}-${count + 1}${ext}`;
  });
}
