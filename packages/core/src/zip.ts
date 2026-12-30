import { sanitizeDownloadFilename } from './filename.ts';

export interface SafeZipInputEntry {
  readonly name: string;
  readonly input: Uint8Array | ArrayBuffer | Blob | string;
  readonly lastModified?: Date;
}

const MAX_ZIP_ENTRY_LENGTH = 180;

export function sanitizeZipEntries<T extends { readonly name: string }>(
  entries: readonly T[],
  fallbackStem = 'item',
): (T & { readonly name: string })[] {
  const seen = new Set<string>();

  return entries.map((entry) => {
    const sanitized = sanitizeDownloadFilename(entry.name, fallbackStem);
    const lower = sanitized.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      return { ...entry, name: sanitized };
    }

    const dotIdx = sanitized.lastIndexOf('.');
    const hasExt = dotIdx > 0;
    const stem = hasExt ? sanitized.slice(0, dotIdx) : sanitized;
    const ext = hasExt ? sanitized.slice(dotIdx) : '';

    let counter = 2;
    let candidate = sanitized;
    while (seen.has(candidate.toLowerCase())) {
      const suffix = `-${counter}`;
      const maxStemLen = Math.max(1, MAX_ZIP_ENTRY_LENGTH - suffix.length - ext.length);
      const trimmedStem = stem.slice(0, maxStemLen).replace(/[. ]+$/, '') || 'item';
      candidate = `${trimmedStem}${suffix}${ext}`;
      counter += 1;
    }

    seen.add(candidate.toLowerCase());
    return { ...entry, name: candidate };
  });
}

export async function buildSafeZipBlob(entries: readonly SafeZipInputEntry[]): Promise<Blob> {
  const normalized = sanitizeZipEntries(entries);
  const { downloadZip } = await import('client-zip');
  return downloadZip(normalized).blob();
}
