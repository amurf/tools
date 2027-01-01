import { isRecord } from '@tools/core';
import type { ExtractedPdfPage, PdfTextSpan } from './layout-reconstructor.ts';

export type PdfToMdErrorCode = 'ENCRYPTED_PDF' | 'INVALID_PDF' | 'CANCELLED' | 'LOAD_FAILED';

export class PdfToMdError extends Error {
  readonly code: PdfToMdErrorCode;
  constructor(code: PdfToMdErrorCode, message: string) {
    super(message);
    this.name = 'PdfToMdError';
    this.code = code;
  }
}

export interface PdfTextContentItemLike {
  readonly str?: string;
  readonly transform?: readonly number[];
  readonly width?: number;
  readonly height?: number;
  readonly fontName?: string;
  readonly hasEOL?: boolean;
}

export interface PdfTextStyleLike {
  readonly fontFamily?: string;
}

export interface PdfPageLike {
  readonly getViewport: (params: { readonly scale: number }) => {
    readonly width: number;
    readonly height: number;
    readonly transform: readonly number[];
  };
  readonly getTextContent: () => Promise<{
    readonly items: readonly object[];
    readonly styles: Readonly<Record<string, PdfTextStyleLike | undefined>>;
  }>;
  readonly getOperatorList?: () => Promise<unknown>;
  readonly commonObjs?: {
    readonly has?: (name: string) => boolean;
    readonly get?: (name: string) => unknown;
  };
  readonly cleanup: () => void;
}

export interface PdfDocumentLike {
  readonly numPages: number;
  readonly getPage: (pageNumber: number) => Promise<PdfPageLike>;
}

export interface PdfExtractionSession {
  readonly openDocument: (bytes: Uint8Array) => { readonly promise: Promise<PdfDocumentLike> };
  readonly destroy: () => Promise<void>;
}

export type PdfExtractionSessionFactory = (signal?: AbortSignal) => Promise<PdfExtractionSession>;

export interface ExtractPdfPagesOptions {
  readonly pageNumbers?: readonly number[];
  readonly onProgress?: (percent: number, completed: number, total: number) => void;
  readonly shouldCancel?: () => boolean;
  readonly signal?: AbortSignal;
  readonly createSession?: PdfExtractionSessionFactory;
}

export interface ExtractedPdfDocument {
  readonly totalPages: number;
  readonly pages: readonly ExtractedPdfPage[];
  readonly isScannedOrEmpty: boolean;
}

const defaultSession: PdfExtractionSessionFactory = async (signal) =>
  (await import('@tools/engine-pdf')).createEphemeralPdfSession(signal);

const asNum = (v: unknown): number => (typeof v === 'number' ? v : 0);

async function openPdfDoc(
  session: PdfExtractionSession,
  bytes: Uint8Array,
  isCancelled: () => boolean,
  cancelMsg: string,
): Promise<PdfDocumentLike> {
  try {
    return await session.openDocument(bytes).promise;
  } catch (err: unknown) {
    if (isCancelled()) throw new PdfToMdError('CANCELLED', cancelMsg);
    const { classifyPdfJsError } = await import('@tools/engine-pdf');
    const classified = classifyPdfJsError(err);
    if (classified.code === 'ENCRYPTED_PDF') {
      throw new PdfToMdError(
        'ENCRYPTED_PDF',
        'This PDF is password-protected. Remove password protection before converting to Markdown.',
      );
    }
    if (classified.code === 'INVALID_PDF') {
      throw new PdfToMdError(
        'INVALID_PDF',
        'This file does not appear to be a valid PDF document.',
      );
    }
    if (classified.code === 'CANCELLED') throw new PdfToMdError('CANCELLED', cancelMsg);
    throw new PdfToMdError(
      'LOAD_FAILED',
      'Could not open PDF locally (if offline, download tools in About while online).',
    );
  }
}

function resolveFont(
  page: PdfPageLike,
  rawName: string,
  styles: Readonly<Record<string, PdfTextStyleLike | undefined>>,
): { fontName: string; fontFamily: string } {
  let fontName = rawName;
  try {
    if (page.commonObjs?.has?.(rawName)) {
      const obj = page.commonObjs.get?.(rawName);
      if (isRecord(obj)) {
        if (typeof obj['name'] === 'string' && obj['name']) fontName = obj['name'];
        if (obj['bold'] === true && !/bold/i.test(fontName)) fontName = `${fontName}-Bold`;
        if (obj['italic'] === true && !/italic|oblique/i.test(fontName))
          fontName = `${fontName}-Italic`;
      }
    }
  } catch {
    // Font object may not be populated on commonObjs; fall back cleanly.
  }
  return { fontName, fontFamily: styles[rawName]?.fontFamily ?? '' };
}

function extractSpans(
  page: PdfPageLike,
  vp: { readonly width: number; readonly height: number; readonly transform: readonly number[] },
  items: readonly object[],
  styles: Readonly<Record<string, PdfTextStyleLike | undefined>>,
): PdfTextSpan[] {
  const [m0 = 1, m1 = 0, m2 = 0, m3 = -1, m4 = 0, m5 = vp.height] = vp.transform;
  const spans: PdfTextSpan[] = [];
  for (const item of items) {
    if (!isRecord(item) || typeof item['str'] !== 'string' || !item['str']) continue;
    const str = item['str'];
    const tx = Array.isArray(item['transform']) ? item['transform'] : [11, 0, 0, 11, 0, 0];
    const [t0, t1, t2, t3, t4, t5] = [0, 1, 2, 3, 4, 5].map((i) => asNum(tx[i]));
    const rawH = typeof item['height'] === 'number' && item['height'] > 0 ? item['height'] : 0;
    const fontSize = Math.hypot(t0 ?? 0, t1 ?? 0) || Math.hypot(t2 ?? 0, t3 ?? 0) || rawH || 11;
    const width =
      typeof item['width'] === 'number' && item['width'] > 0
        ? item['width']
        : Math.max(0, str.length * fontSize * 0.5);
    const { fontName, fontFamily } = resolveFont(
      page,
      typeof item['fontName'] === 'string' ? item['fontName'] : '',
      styles,
    );
    spans.push({
      str,
      x: m0 * (t4 ?? 0) + m2 * (t5 ?? 0) + m4,
      y: vp.height - (m1 * (t4 ?? 0) + m3 * (t5 ?? 0) + m5),
      width,
      height: rawH || fontSize,
      fontSize,
      fontName,
      fontFamily,
      hasEOL: item['hasEOL'] === true,
    });
  }
  return spans;
}

export async function inspectPdfPageCount(
  pdfBytes: Uint8Array,
  options: {
    readonly signal?: AbortSignal;
    readonly createSession?: PdfExtractionSessionFactory;
  } = {},
): Promise<number> {
  const session = await (options.createSession ?? defaultSession)(options.signal);
  try {
    return (
      await openPdfDoc(
        session,
        pdfBytes,
        () => Boolean(options.signal?.aborted),
        'PDF inspection cancelled.',
      )
    ).numPages;
  } finally {
    await session.destroy();
  }
}

export async function extractPdfPages(
  pdfBytes: Uint8Array,
  options: ExtractPdfPagesOptions = {},
): Promise<ExtractedPdfDocument> {
  const session = await (options.createSession ?? defaultSession)(options.signal);
  const cancelled = (): boolean =>
    Boolean(options.shouldCancel?.()) || Boolean(options.signal?.aborted);
  try {
    const doc = await openPdfDoc(session, pdfBytes, cancelled, 'PDF extraction cancelled.');
    const totalPages = doc.numPages;
    const requested = options.pageNumbers?.length
      ? options.pageNumbers.filter((n) => n >= 1 && n <= totalPages)
      : Array.from({ length: totalPages }, (_, i) => i + 1);

    const pages: ExtractedPdfPage[] = [];
    let nonWs = 0;
    for (let idx = 0; idx < requested.length; idx++) {
      if (cancelled()) throw new PdfToMdError('CANCELLED', 'PDF extraction cancelled.');
      const pageNum = requested[idx];
      if (!pageNum) continue;
      const page = await doc.getPage(pageNum);
      try {
        const vp = page.getViewport({ scale: 1 });
        if (page.getOperatorList) await page.getOperatorList().catch(() => undefined);
        const content = await page.getTextContent();
        const spans = extractSpans(page, vp, content.items, content.styles);
        for (const s of spans) nonWs += s.str.trim().length;
        pages.push({ pageNumber: pageNum, width: vp.width, height: vp.height, spans });
      } finally {
        page.cleanup();
      }
      const done = idx + 1;
      options.onProgress?.(
        Math.round((done / Math.max(1, requested.length)) * 100),
        done,
        requested.length,
      );
    }
    return { totalPages, pages, isScannedOrEmpty: nonWs === 0 };
  } finally {
    await session.destroy();
  }
}

export const deriveMarkdownFilename = (pdfFilename: string): string =>
  `${
    pdfFilename
      .trim()
      .replace(/\.pdf$/i, '')
      .trim() || 'document'
  }.md`;
