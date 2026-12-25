export interface CompressQueueItem {
  readonly id: string;
  readonly file: File;
  readonly originalUrl: string;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  outputUrl: string;
  outputBlob: Blob | null;
  outputFile: File | null;
  outputName: string;
  outputBytes: number;
  outputWidth: number;
  outputHeight: number;
  outputMime: string;
  usedNativeFallback: boolean;
  status: 'pending' | 'processing' | 'done' | 'error';
  errorMessage: string;
}

export function createPendingCompressItem(
  id: string,
  file: File,
  originalUrl: string,
): CompressQueueItem {
  return {
    id,
    file,
    originalUrl,
    naturalWidth: 0,
    naturalHeight: 0,
    outputUrl: '',
    outputBlob: null,
    outputFile: null,
    outputName: file.name,
    outputBytes: 0,
    outputWidth: 0,
    outputHeight: 0,
    outputMime: file.type,
    usedNativeFallback: false,
    status: 'pending',
    errorMessage: '',
  };
}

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

const FORMAT_EXT_MAP: Record<ResolvedImageFormat, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
};

export function buildCompressedFilename(originalName: string, format: ResolvedImageFormat): string {
  const base = originalName.replace(/\.[^.]+$/, '') || 'image';
  return `${base}.${FORMAT_EXT_MAP[format]}`;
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
