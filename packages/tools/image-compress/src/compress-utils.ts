import { stripFileExtension } from '@tools/core';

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

export type OutputFormatChoice = 'keep' | 'jpeg' | 'png' | 'webp';
export type ResolvedImageFormat = 'jpeg' | 'png' | 'webp';
export type QualityPreset = 'small' | 'balanced' | 'high';

export const QUALITY_PRESET_VALUES: Record<QualityPreset, number> = {
  small: 60,
  balanced: 78,
  high: 90,
};

const FORMAT_EXT: Record<ResolvedImageFormat, string> = { jpeg: 'jpg', png: 'png', webp: 'webp' };

export const createPendingCompressItem = (
  id: string,
  file: File,
  originalUrl: string,
): CompressQueueItem => ({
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
});

export function resolveOutputFormat(
  choice: OutputFormatChoice,
  originalMime: string,
  originalName?: string,
): ResolvedImageFormat {
  if (choice !== 'keep') return choice;
  const src = `${originalMime} ${originalName ?? ''}`.toLowerCase();
  if (src.includes('image/png') || src.endsWith('.png')) return 'png';
  if (src.includes('image/webp') || src.endsWith('.webp')) return 'webp';
  return 'jpeg';
}

export const buildCompressedFilename = (
  originalName: string,
  format: ResolvedImageFormat,
): string => `${stripFileExtension(originalName) || 'image'}.${FORMAT_EXT[format]}`;

export function makeUniqueZipNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((raw) => {
    const key = raw.toLowerCase();
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    if (n === 0) return raw;
    const dot = raw.lastIndexOf('.');
    return dot > 0 ? `${raw.slice(0, dot)}-${n + 1}${raw.slice(dot)}` : `${raw}-${n + 1}`;
  });
}

export function formatByteSavings(
  originalBytes: number,
  outputBytes: number,
): { readonly deltaPercent: number; readonly label: string; readonly saved: boolean } {
  if (originalBytes <= 0) return { deltaPercent: 0, label: '0%', saved: false };
  const diff = originalBytes - outputBytes;
  const pct = Math.round((Math.abs(diff) / originalBytes) * 100);
  return {
    deltaPercent: diff >= 0 ? -pct : pct,
    label: `${diff >= 0 ? '-' : '+'}${pct}%`,
    saved: diff >= 0,
  };
}
