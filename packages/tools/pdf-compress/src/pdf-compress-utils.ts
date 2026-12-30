import { BYTES_PER_MB, clampNumber } from '@tools/core';

export type CompressionMode = 'lossless' | 'balanced' | 'smallest';
export type TargetSizePreset = 'none' | '1mb' | '2mb' | '5mb';

export type CompressionSettings = {
  readonly mode: CompressionMode;
  readonly dpi: number;
  readonly jpegQuality: number;
  readonly grayscale: boolean;
  readonly stripMetadata: boolean;
  readonly targetPreset: TargetSizePreset;
};
export type ImagePassConfig = {
  readonly dpi: number;
  readonly jpegQuality: number;
  readonly grayscale: boolean;
};
export type CompressionTelemetry = {
  readonly originalBytes: number;
  readonly candidateBytes: number;
  readonly finalBytes: number;
  readonly savedBytes: number;
  readonly percentChange: number;
  readonly percentLabel: string;
  readonly wasAlreadyOptimal: boolean;
  readonly keptOriginal: boolean;
  readonly meetsTarget: boolean | null;
};
export type DownsampledDimensions = {
  readonly width: number;
  readonly height: number;
  readonly wasDownscaled: boolean;
};

const TARGET_BYTES: Readonly<Record<TargetSizePreset, number | null>> = {
  none: null,
  '1mb': BYTES_PER_MB,
  '2mb': 2 * BYTES_PER_MB,
  '5mb': 5 * BYTES_PER_MB,
};

export const getDefaultModeSettings = (mode: CompressionMode): CompressionSettings => ({
  mode,
  dpi: mode === 'smallest' ? 110 : 150,
  jpegQuality: mode === 'smallest' ? 58 : 78,
  grayscale: false,
  stripMetadata: true,
  targetPreset: 'none',
});

export const getTargetSizeBytes = (preset: TargetSizePreset): number | null => TARGET_BYTES[preset];

export function buildTargetCompressionLadder(s: CompressionSettings): readonly ImagePassConfig[] {
  const first: ImagePassConfig = {
    dpi: clampNumber(Math.round(s.dpi), 72, 300),
    jpegQuality: clampNumber(Math.round(s.jpegQuality), 30, 95),
    grayscale: s.grayscale,
  };
  if (s.targetPreset === 'none') return [first];
  const ladder = [first];
  const add = (dpi: number, jpegQuality: number): void => {
    const prev = ladder[ladder.length - 1] ?? first;
    if (dpi < prev.dpi || jpegQuality < prev.jpegQuality)
      ladder.push({ dpi, jpegQuality, grayscale: s.grayscale });
  };
  add(
    Math.max(96, Math.min(first.dpi - 25, Math.round(first.dpi * 0.78))),
    Math.max(42, first.jpegQuality - 16),
  );
  const prev = ladder[ladder.length - 1] ?? first;
  add(Math.max(72, Math.min(prev.dpi - 20, 96)), Math.max(35, prev.jpegQuality - 14));
  return ladder;
}

export function computeCompressionTelemetry(
  originalBytes: number,
  candidateBytes: number,
  opts: { readonly targetBytes?: number | null; readonly mustUseCandidate?: boolean } = {},
): CompressionTelemetry {
  const [orig, cand] = [Math.max(0, originalBytes), Math.max(0, candidateBytes)];
  const wasAlreadyOptimal = cand >= orig;
  const keptOriginal = wasAlreadyOptimal && !(opts.mustUseCandidate ?? false);
  const finalBytes = keptOriginal ? orig : cand;
  const percentChange = orig > 0 ? ((finalBytes - orig) / orig) * 100 : 0;
  const pct = Math.abs(percentChange) < 0.05 ? 0 : percentChange;
  const target = opts.targetBytes ?? null;
  return {
    originalBytes: orig,
    candidateBytes: cand,
    finalBytes,
    savedBytes: orig - finalBytes,
    percentChange,
    percentLabel: `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`,
    wasAlreadyOptimal,
    keptOriginal,
    meetsTarget: target !== null ? finalBytes <= target : null,
  };
}

export function computeDownsampledImageDimensions(
  naturalW: number,
  naturalH: number,
  pageW: number,
  pageH: number,
  targetDpi: number,
): DownsampledDimensions {
  const [w, h] = [Math.max(1, Math.round(naturalW)), Math.max(1, Math.round(naturalH))];
  const [pw, ph] = [pageW > 0 ? pageW : 612, pageH > 0 ? pageH : 792];
  const dpi = clampNumber(targetDpi, 72, 300);
  const maxL = Math.max(1, Math.round((Math.max(pw, ph) / 72) * dpi));
  const maxS = Math.max(1, Math.round((Math.min(pw, ph) / 72) * dpi));
  const scale = Math.min(1, maxL / Math.max(w, h), maxS / Math.min(w, h));
  if (scale >= 0.99) return { width: w, height: h, wasDownscaled: false };
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    wasDownscaled: true,
  };
}

export const buildCompressedPdfName = (name: string): string =>
  `${(name.trim() || 'document').replace(/\.pdf$/i, '').trim() || 'document'}-compressed.pdf`;

export function makeUniquePdfZipNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((raw) => {
    const clean = raw.trim() || 'document-compressed.pdf';
    const key = clean.toLowerCase();
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    if (n === 0) return clean;
    const dot = clean.lastIndexOf('.');
    return dot > 0 ? `${clean.slice(0, dot)}-${n + 1}${clean.slice(dot)}` : `${clean}-${n + 1}`;
  });
}
