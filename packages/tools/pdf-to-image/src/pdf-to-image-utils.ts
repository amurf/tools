import {
  parsePageRange as parseCorePageRange,
  type PageRangeResult,
  type QuarterTurnDegrees,
} from '@tools/core';

export const MOBILE_MAX_RENDER_PIXELS = 16_000_000;
export type PdfRenderDpi = 150 | 200 | 300;
export type PdfImageFormat = 'png' | 'jpeg' | 'webp';
export type PageRangeParseResult = PageRangeResult;
export type PageRenderDimensions = {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly effectiveDpi: number;
  readonly wasClamped: boolean;
};

const FORMAT_INFO: Readonly<Record<PdfImageFormat, { ext: string; mime: string }>> = {
  png: { ext: 'png', mime: 'image/png' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  webp: { ext: 'webp', mime: 'image/webp' },
};

export const formatToExtension = (f: PdfImageFormat): string => FORMAT_INFO[f].ext;
export const formatToMime = (f: PdfImageFormat): string => FORMAT_INFO[f].mime;
export const parsePageRange = (input: string, totalPages: number): PageRangeParseResult =>
  parseCorePageRange(input, totalPages, { emptyMeansAll: false, allowAllKeyword: false });

export function formatPageRange(pages: readonly number[]): string {
  const unique = Array.from(new Set(pages.filter((n) => Number.isInteger(n) && n >= 1))).toSorted(
    (a, b) => a - b,
  );
  if (unique.length === 0) return '';
  const segs: string[] = [];
  let [start, prev] = [unique[0] ?? 1, unique[0] ?? 1];
  for (let i = 1; i < unique.length; i += 1) {
    const cur = unique[i] ?? prev;
    if (cur === prev + 1) prev = cur;
    else {
      segs.push(start === prev ? String(start) : `${start}-${prev}`);
      start = prev = cur;
    }
  }
  segs.push(start === prev ? String(start) : `${start}-${prev}`);
  return segs.join(', ');
}

export function computePageRenderDimensions(
  pageW: number,
  pageH: number,
  rotation: QuarterTurnDegrees,
  dpi: PdfRenderDpi,
  isMobile: boolean,
): PageRenderDimensions {
  const [sw, sh] = [Math.max(1, pageW), Math.max(1, pageH)];
  const [vw, vh] = rotation === 90 || rotation === 270 ? [sh, sw] : [sw, sh];
  const desired = dpi / 72;
  const [rw, rh] = [Math.max(1, Math.round(vw * desired)), Math.max(1, Math.round(vh * desired))];
  if (!isMobile || rw * rh <= MOBILE_MAX_RENDER_PIXELS)
    return { width: rw, height: rh, scale: desired, effectiveDpi: dpi, wasClamped: false };

  const clamped = desired * Math.sqrt(MOBILE_MAX_RENDER_PIXELS / (rw * rh));
  let [width, height] = [
    Math.max(1, Math.floor(vw * clamped)),
    Math.max(1, Math.floor(vh * clamped)),
  ];
  while (width * height > MOBILE_MAX_RENDER_PIXELS) {
    if (width >= height && width > 1) width -= 1;
    else if (height > 1) height -= 1;
    else break;
  }
  const scale = Math.min(width / vw, height / vh);
  return {
    width,
    height,
    scale,
    effectiveDpi: Math.max(1, Math.round(scale * 72)),
    wasClamped: true,
  };
}

export function sanitizePdfStem(fileName: string): string {
  const noExt = fileName.trim().replace(/\.pdf$/i, '');
  let safe = '';
  for (let i = 0; i < noExt.length; i += 1)
    safe += noExt.charCodeAt(i) < 0x20 ? '-' : (noExt[i] ?? '');
  return (
    safe
      .replace(/[<>:"/\\|?*]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[.\s-]+|[.\s-]+$/g, '') || 'document'
  );
}

export const formatPageFilename = (
  src: string,
  page: number,
  total: number,
  format: PdfImageFormat,
): string =>
  `${sanitizePdfStem(src)}-page-${String(Math.max(1, page)).padStart(Math.max(2, String(Math.max(1, total)).length), '0')}.${formatToExtension(format)}`;

export const formatZipFilename = (src: string): string => `${sanitizePdfStem(src)}-pages.zip`;
