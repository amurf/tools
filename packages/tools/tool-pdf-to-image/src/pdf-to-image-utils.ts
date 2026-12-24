import type { QuarterTurnDegrees } from '@suite/core';

export const MOBILE_MAX_RENDER_PIXELS = 16_000_000;

export type PdfRenderDpi = 150 | 200 | 300;
export type PdfImageFormat = 'png' | 'jpeg' | 'webp';

export type PageRangeParseResult =
  | { readonly ok: true; readonly pages: readonly number[] }
  | { readonly ok: false; readonly error: string };

export interface PageRenderDimensions {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly effectiveDpi: number;
  readonly wasClamped: boolean;
}

const FORMAT_EXTENSION: Readonly<Record<PdfImageFormat, string>> = {
  png: 'png',
  jpeg: 'jpg',
  webp: 'webp',
};

const FORMAT_MIME: Readonly<Record<PdfImageFormat, string>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

export function formatToExtension(format: PdfImageFormat): string {
  return FORMAT_EXTENSION[format];
}

export function formatToMime(format: PdfImageFormat): string {
  return FORMAT_MIME[format];
}

/**
 * Parses a human-entered page range (e.g. "1-3, 5, 5") against `totalPages` into
 * deduplicated, ascending 1-based page numbers.
 */
export function parsePageRange(input: string, totalPages: number): PageRangeParseResult {
  const trimmed = input.trim();
  if (trimmed === '') {
    return { ok: true, pages: [] };
  }
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    return { ok: false, error: 'Load a PDF before selecting pages.' };
  }

  const selected = new Set<number>();
  const parts = trimmed.split(',');

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (part === '') {
      return { ok: false, error: 'Empty segment in page range (e.g. "1-3, 5").' };
    }

    if (part.includes('-')) {
      const bounds = part.split('-');
      if (bounds.length !== 2) {
        return { ok: false, error: `Invalid range "${part}". Use "start-end", e.g. "1-3".` };
      }
      const startStr = bounds[0]?.trim() ?? '';
      const endStr = bounds[1]?.trim() ?? '';
      if (!/^\d+$/.test(startStr) || !/^\d+$/.test(endStr)) {
        return { ok: false, error: `Invalid range "${part}". Use positive page numbers.` };
      }
      const start = Number.parseInt(startStr, 10);
      const end = Number.parseInt(endStr, 10);
      if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
        return {
          ok: false,
          error: `Range "${part}" is outside pages 1–${totalPages}.`,
        };
      }
      if (start > end) {
        return {
          ok: false,
          error: `Range "${part}" is reversed. Start page must be <= end page.`,
        };
      }
      for (let page = start; page <= end; page += 1) {
        selected.add(page);
      }
    } else {
      if (!/^\d+$/.test(part)) {
        return { ok: false, error: `Invalid page number "${part}".` };
      }
      const page = Number.parseInt(part, 10);
      if (page < 1 || page > totalPages) {
        return {
          ok: false,
          error: `Page ${page} is outside pages 1–${totalPages}.`,
        };
      }
      selected.add(page);
    }
  }

  return {
    ok: true,
    pages: Array.from(selected).toSorted((a, b) => a - b),
  };
}

/**
 * Formats 1-based page numbers into compact range notation (e.g. `[1, 2, 3, 5]` -> `"1-3, 5"`).
 */
export function formatPageRange(pages: readonly number[]): string {
  const unique = Array.from(new Set(pages.filter((n) => Number.isInteger(n) && n >= 1))).toSorted(
    (a, b) => a - b,
  );
  if (unique.length === 0) return '';

  const segments: string[] = [];
  let start = unique[0] ?? 1;
  let prev = start;

  for (let i = 1; i < unique.length; i += 1) {
    const current = unique[i] ?? prev;
    if (current === prev + 1) {
      prev = current;
    } else {
      segments.push(start === prev ? String(start) : `${start}-${prev}`);
      start = current;
      prev = current;
    }
  }
  segments.push(start === prev ? String(start) : `${start}-${prev}`);
  return segments.join(', ');
}

/**
 * Computes rendered pixel dimensions and scale from PDF page points, clockwise `/Rotate`,
 * target DPI (150/200/300), and mobile 16 MP safety clamping.
 */
export function computePageRenderDimensions(
  pageWidthPt: number,
  pageHeightPt: number,
  rotation: QuarterTurnDegrees,
  dpi: PdfRenderDpi,
  isMobile: boolean,
): PageRenderDimensions {
  const safeW = Math.max(1, pageWidthPt);
  const safeH = Math.max(1, pageHeightPt);
  const swapAxes = rotation === 90 || rotation === 270;
  const visualW = swapAxes ? safeH : safeW;
  const visualH = swapAxes ? safeW : safeH;

  const desiredScale = dpi / 72;
  const rawWidth = Math.max(1, Math.round(visualW * desiredScale));
  const rawHeight = Math.max(1, Math.round(visualH * desiredScale));

  if (!isMobile || rawWidth * rawHeight <= MOBILE_MAX_RENDER_PIXELS) {
    return {
      width: rawWidth,
      height: rawHeight,
      scale: desiredScale,
      effectiveDpi: dpi,
      wasClamped: false,
    };
  }

  const areaFactor = Math.sqrt(MOBILE_MAX_RENDER_PIXELS / (rawWidth * rawHeight));
  const clampedScale = desiredScale * areaFactor;
  let width = Math.max(1, Math.floor(visualW * clampedScale));
  let height = Math.max(1, Math.floor(visualH * clampedScale));

  while (width * height > MOBILE_MAX_RENDER_PIXELS) {
    if (width >= height && width > 1) width -= 1;
    else if (height > 1) height -= 1;
    else break;
  }

  const finalScale = Math.min(width / visualW, height / visualH);
  return {
    width,
    height,
    scale: finalScale,
    effectiveDpi: Math.max(1, Math.round(finalScale * 72)),
    wasClamped: true,
  };
}

function replaceControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    out += code < 0x20 ? '-' : (input[i] ?? '');
  }
  return out;
}

/**
 * Strips `.pdf` and removes unsafe path/filename characters with a safe `'document'` fallback.
 */
export function sanitizePdfStem(fileName: string): string {
  const withoutExt = fileName.trim().replace(/\.pdf$/i, '');
  const cleaned = replaceControlChars(withoutExt)
    .replace(/[<>:"/\\|?*]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[.\s-]+|[.\s-]+$/g, '');
  return cleaned.length > 0 ? cleaned : 'document';
}

export function formatPageFilename(
  sourceFileName: string,
  pageNumber: number,
  totalPages: number,
  format: PdfImageFormat,
): string {
  const stem = sanitizePdfStem(sourceFileName);
  const padWidth = Math.max(2, String(Math.max(1, totalPages)).length);
  const padded = String(Math.max(1, pageNumber)).padStart(padWidth, '0');
  return `${stem}-page-${padded}.${formatToExtension(format)}`;
}

export function formatZipFilename(sourceFileName: string): string {
  return `${sanitizePdfStem(sourceFileName)}-pages.zip`;
}
