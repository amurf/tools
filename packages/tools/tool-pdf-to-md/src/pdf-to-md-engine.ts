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

async function createDefaultPdfSession(signal?: AbortSignal): Promise<PdfExtractionSession> {
  const { createEphemeralPdfSession } = await import('@suite/engine-pdf');
  return createEphemeralPdfSession(signal);
}

function isPasswordError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'PasswordException') return true;
  return /password/i.test(error.message);
}

function isInvalidPdfError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'InvalidPDFException' ||
    error.name === 'FormatError' ||
    /invalid pdf|corrupt/i.test(error.message)
  );
}

function resolveFontDescriptor(
  page: PdfPageLike,
  rawFontName: string,
  styles: Readonly<Record<string, PdfTextStyleLike | undefined>>,
): { readonly fontName: string; readonly fontFamily: string } {
  const styleFamily = styles[rawFontName]?.fontFamily ?? '';
  let resolvedName = rawFontName;

  if (page.commonObjs?.has && page.commonObjs.get) {
    try {
      if (page.commonObjs.has(rawFontName)) {
        const fontObj = page.commonObjs.get(rawFontName);
        if (fontObj && typeof fontObj === 'object') {
          const record = fontObj as {
            readonly name?: unknown;
            readonly bold?: unknown;
            readonly italic?: unknown;
          };
          if (typeof record.name === 'string' && record.name.length > 0) {
            resolvedName = record.name;
          }
          if (record.bold === true && !/bold/i.test(resolvedName)) {
            resolvedName = `${resolvedName}-Bold`;
          }
          if (record.italic === true && !/italic|oblique/i.test(resolvedName)) {
            resolvedName = `${resolvedName}-Italic`;
          }
        }
      }
    } catch {
      // Font object may not be populated on commonObjs in some streams; fall back cleanly.
    }
  }

  return { fontName: resolvedName, fontFamily: styleFamily };
}

function isTextItem(item: object): item is PdfTextContentItemLike {
  return 'str' in item && typeof (item as { str?: unknown }).str === 'string';
}

function extractSpansFromTextContent(
  page: PdfPageLike,
  viewport: {
    readonly width: number;
    readonly height: number;
    readonly transform: readonly number[];
  },
  items: readonly object[],
  styles: Readonly<Record<string, PdfTextStyleLike | undefined>>,
): PdfTextSpan[] {
  const m0 = viewport.transform[0] ?? 1;
  const m1 = viewport.transform[1] ?? 0;
  const m2 = viewport.transform[2] ?? 0;
  const m3 = viewport.transform[3] ?? -1;
  const m4 = viewport.transform[4] ?? 0;
  const m5 = viewport.transform[5] ?? viewport.height;

  const spans: PdfTextSpan[] = [];
  for (const rawItem of items) {
    if (!isTextItem(rawItem)) continue;
    const str = rawItem.str ?? '';
    if (str.length === 0) continue;

    const tx = rawItem.transform ?? [11, 0, 0, 11, 0, 0];
    const t0 = tx[0] ?? 0;
    const t1 = tx[1] ?? 0;
    const t2 = tx[2] ?? 0;
    const t3 = tx[3] ?? 0;
    const t4 = tx[4] ?? 0;
    const t5 = tx[5] ?? 0;

    const xVp = m0 * t4 + m2 * t5 + m4;
    const yVp = m1 * t4 + m3 * t5 + m5;
    const x = xVp;
    const y = viewport.height - yVp;

    const scaleA = Math.hypot(t0, t1);
    const scaleB = Math.hypot(t2, t3);
    const fallbackHeight =
      typeof rawItem.height === 'number' && rawItem.height > 0 ? rawItem.height : 11;
    const fontSize = scaleA > 0 ? scaleA : scaleB > 0 ? scaleB : fallbackHeight;
    const width =
      typeof rawItem.width === 'number' && rawItem.width > 0
        ? rawItem.width
        : Math.max(0, str.length * fontSize * 0.5);
    const height =
      typeof rawItem.height === 'number' && rawItem.height > 0 ? rawItem.height : fontSize;

    const rawFontName = typeof rawItem.fontName === 'string' ? rawItem.fontName : '';
    const { fontName, fontFamily } = resolveFontDescriptor(page, rawFontName, styles);

    spans.push({
      str,
      x,
      y,
      width,
      height,
      fontSize,
      fontName,
      fontFamily,
      hasEOL: rawItem.hasEOL === true,
    });
  }
  return spans;
}

/**
 * Inspects a PDF's page count without retaining a worker, detecting password-protected
 * and malformed PDFs cleanly before full sequential text extraction.
 */
export async function inspectPdfPageCount(
  pdfBytes: Uint8Array,
  options: {
    readonly signal?: AbortSignal;
    readonly createSession?: PdfExtractionSessionFactory;
  } = {},
): Promise<number> {
  const sessionFactory = options.createSession ?? createDefaultPdfSession;
  const session = await sessionFactory(options.signal);
  try {
    const doc = await session.openDocument(pdfBytes).promise;
    return doc.numPages;
  } catch (error: unknown) {
    if (options.signal?.aborted) {
      throw new PdfToMdError('CANCELLED', 'PDF inspection cancelled.');
    }
    if (isPasswordError(error)) {
      throw new PdfToMdError(
        'ENCRYPTED_PDF',
        'This PDF is password-protected. Remove password protection before converting to Markdown.',
      );
    }
    if (isInvalidPdfError(error)) {
      throw new PdfToMdError(
        'INVALID_PDF',
        'This file does not appear to be a valid PDF document.',
      );
    }
    throw new PdfToMdError(
      'LOAD_FAILED',
      'Could not open PDF locally (if offline, download tools in About while online).',
    );
  } finally {
    await session.destroy();
  }
}

/**
 * Extracts positioned text spans sequentially (`concurrency = 1`) from a PDF using an ephemeral
 * `pdfjs-dist` worker session, guaranteeing immediate worker termination on completion, cancel,
 * or error.
 */
export async function extractPdfPages(
  pdfBytes: Uint8Array,
  options: ExtractPdfPagesOptions = {},
): Promise<ExtractedPdfDocument> {
  const sessionFactory = options.createSession ?? createDefaultPdfSession;
  const session = await sessionFactory(options.signal);

  try {
    let doc: PdfDocumentLike;
    try {
      doc = await session.openDocument(pdfBytes).promise;
    } catch (error: unknown) {
      if (options.shouldCancel?.() || options.signal?.aborted) {
        throw new PdfToMdError('CANCELLED', 'PDF extraction cancelled.');
      }
      if (isPasswordError(error)) {
        throw new PdfToMdError(
          'ENCRYPTED_PDF',
          'This PDF is password-protected. Remove password protection before converting to Markdown.',
        );
      }
      if (isInvalidPdfError(error)) {
        throw new PdfToMdError(
          'INVALID_PDF',
          'This file does not appear to be a valid PDF document.',
        );
      }
      throw new PdfToMdError(
        'LOAD_FAILED',
        'Could not open PDF locally (if offline, download tools in About while online).',
      );
    }

    const totalPages = doc.numPages;
    const requestedPages =
      options.pageNumbers && options.pageNumbers.length > 0
        ? options.pageNumbers.filter((n) => n >= 1 && n <= totalPages)
        : Array.from({ length: totalPages }, (_, index) => index + 1);

    const extracted: ExtractedPdfPage[] = [];
    let totalNonWhitespaceChars = 0;

    for (let idx = 0; idx < requestedPages.length; idx++) {
      if (options.shouldCancel?.() || options.signal?.aborted) {
        throw new PdfToMdError('CANCELLED', 'PDF extraction cancelled.');
      }
      const pageNum = requestedPages[idx];
      if (!pageNum) continue;

      const page = await doc.getPage(pageNum);
      try {
        const viewport = page.getViewport({ scale: 1 });
        // Hydrate page.commonObjs font metadata (Bold/Italic/Courier names) without canvas rendering
        if (page.getOperatorList) {
          await page.getOperatorList().catch(() => undefined);
        }
        const content = await page.getTextContent();
        const spans = extractSpansFromTextContent(page, viewport, content.items, content.styles);
        for (const span of spans) {
          totalNonWhitespaceChars += span.str.trim().length;
        }
        extracted.push({
          pageNumber: pageNum,
          width: viewport.width,
          height: viewport.height,
          spans,
        });
      } finally {
        page.cleanup();
      }

      const completed = idx + 1;
      const pct = Math.round((completed / Math.max(1, requestedPages.length)) * 100);
      options.onProgress?.(pct, completed, requestedPages.length);
    }

    return {
      totalPages,
      pages: extracted,
      isScannedOrEmpty: totalNonWhitespaceChars === 0,
    };
  } finally {
    await session.destroy();
  }
}

export function deriveMarkdownFilename(pdfFilename: string): string {
  const trimmed = pdfFilename.trim();
  if (!trimmed) return 'document.md';
  const base = trimmed.replace(/\.pdf$/i, '').trim();
  return `${base || 'document'}.md`;
}
