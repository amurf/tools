export type OutputFormatChoice = 'keep' | 'jpeg' | 'png' | 'webp';
export type ResolvedImageFormat = 'jpeg' | 'png' | 'webp';
export type QualityPreset = 'small' | 'balanced' | 'high';

export const QUALITY_PRESET_VALUES: Record<QualityPreset, number> = {
  small: 60,
  balanced: 78,
  high: 90,
};

export function resolveOutputFormat(
  choice: OutputFormatChoice,
  originalMime: string,
  originalName?: string,
): ResolvedImageFormat {
  if (choice !== 'keep') {
    return choice;
  }
  const normalized = originalMime.toLowerCase();
  if (normalized === 'image/png') return 'png';
  if (normalized === 'image/webp') return 'webp';
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'jpeg';

  if (originalName) {
    const lowerName = originalName.toLowerCase();
    if (lowerName.endsWith('.png')) return 'png';
    if (lowerName.endsWith('.webp')) return 'webp';
    if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'jpeg';
  }
  return 'jpeg';
}

const FORMAT_MIME_MAP: Record<ResolvedImageFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const FORMAT_EXT_MAP: Record<ResolvedImageFormat, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
};

export function formatToMime(format: ResolvedImageFormat): string {
  return FORMAT_MIME_MAP[format];
}

export function formatToExtension(format: ResolvedImageFormat): string {
  return FORMAT_EXT_MAP[format];
}

export function buildCompressedFilename(originalName: string, format: ResolvedImageFormat): string {
  const base = originalName.replace(/\.[^.]+$/, '') || 'image';
  return `${base}.${formatToExtension(format)}`;
}

/**
 * Guarantees unique filenames inside a batch ZIP archive (photo.jpg, photo-2.jpg, ...).
 */
export function makeUniqueZipNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((raw) => {
    const lower = raw.toLowerCase();
    const count = seen.get(lower) ?? 0;
    seen.set(lower, count + 1);
    if (count === 0) return raw;
    const dot = raw.lastIndexOf('.');
    if (dot > 0) {
      return `${raw.slice(0, dot)}-${count + 1}${raw.slice(dot)}`;
    }
    return `${raw}-${count + 1}`;
  });
}

/**
 * Aspect-locked resize calculation that never upscales beyond natural dimensions.
 */
export function computeResizedDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth?: number | null,
  maxHeight?: number | null,
): { readonly width: number; readonly height: number } {
  const validMaxW = maxWidth && maxWidth > 0 ? maxWidth : naturalWidth;
  const validMaxH = maxHeight && maxHeight > 0 ? maxHeight : naturalHeight;
  const scale = Math.min(1, validMaxW / naturalWidth, validMaxH / naturalHeight);
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

/**
 * Verifies genuine WebP container signature ("RIFF" .... "WEBP") to guard against
 * browsers (such as Safari canvas.toBlob) silently emitting PNG bytes.
 */
export function hasWebpSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  return (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

export function formatByteSavings(
  originalBytes: number,
  outputBytes: number,
): {
  readonly deltaPercent: number;
  readonly label: string;
  readonly saved: boolean;
} {
  if (originalBytes <= 0) {
    return { deltaPercent: 0, label: '0%', saved: false };
  }
  const diff = originalBytes - outputBytes;
  const pct = Math.round((Math.abs(diff) / originalBytes) * 100);
  if (diff >= 0) {
    return { deltaPercent: -pct, label: `-${pct}%`, saved: true };
  }
  return { deltaPercent: pct, label: `+${pct}%`, saved: false };
}
