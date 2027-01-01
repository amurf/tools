import type * as PdfLibNs from '@cantoo/pdf-lib';
import type {
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFImage,
  PDFName,
  PDFPage,
  PDFRef,
} from '@cantoo/pdf-lib';
import {
  PdfEngineError,
  clampNumber,
  isRecord,
  normalizeWinAnsiText,
  type NormalizedBox,
} from '@tools/core';
import {
  getPageGeometryFromPdfLibPage,
  normalizedVisualRectToPdfPlacement,
  type PdfStampPlacement,
} from './geometry.ts';

export type PdfLibModule = typeof PdfLibNs;

const ENCRYPTED_PDF_MESSAGE =
  'This PDF is password-protected or encrypted. Remove encryption before opening it locally.';
const INVALID_PDF_MESSAGE = 'Could not open this PDF locally. Ensure the file is a valid PDF.';

export type PdfSignatureDetectionResult = {
  readonly hasSignatures: boolean;
  readonly signatureCount: number;
  readonly fieldNames: readonly string[];
};
export type StampImageOptions = {
  readonly bytes: Uint8Array;
  readonly mime: 'image/png' | 'image/jpeg';
  readonly rect: NormalizedBox;
  readonly opacity?: number;
};
export type StampTextOptions = {
  readonly text: string;
  readonly rect: NormalizedBox;
  readonly fontSize?: number;
  readonly font?: PDFFont;
  readonly colorRgb?: readonly [number, number, number];
  readonly opacity?: number;
  readonly winAnsiFallback?: string;
};
export type StampTextResult = {
  readonly normalizedText: string;
  readonly placement: PdfStampPlacement;
};
export type PdfImagePageInput = {
  readonly bytes: Uint8Array;
  readonly mime: 'image/png' | 'image/jpeg';
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  readonly marginPt?: number;
  readonly imageWidth?: number;
  readonly imageHeight?: number;
  readonly fillPage?: boolean;
};
export type BuildPdfFromImagesOptions = {
  readonly shouldCancel?: () => boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (percent: number) => void;
  readonly useObjectStreams?: boolean;
};

export const loadPdfLib = (): Promise<PdfLibModule> => import('@cantoo/pdf-lib');
const embedImg = (
  doc: PDFDocument,
  bytes: Uint8Array,
  mime: 'image/png' | 'image/jpeg',
): Promise<PDFImage> => (mime === 'image/png' ? doc.embedPng(bytes) : doc.embedJpg(bytes));
const isPdfRef = (v: unknown): v is PDFRef =>
  isRecord(v) && typeof v.objectNumber === 'number' && 'generationNumber' in v;

export async function loadUnencryptedPdfDocument(bytes: Uint8Array): Promise<PDFDocument> {
  const { PDFDocument: Doc } = await loadPdfLib();
  let doc: PDFDocument;
  try {
    doc = await Doc.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  } catch (error: unknown) {
    if (error instanceof PdfEngineError) throw error;
    if (/encrypt|password/i.test(error instanceof Error ? error.message : String(error))) {
      throw new PdfEngineError('ENCRYPTED_PDF', ENCRYPTED_PDF_MESSAGE, { cause: error });
    }
    throw new PdfEngineError('INVALID_PDF', INVALID_PDF_MESSAGE, { cause: error });
  }
  if (doc.isEncrypted || doc.context.trailerInfo.Encrypt !== undefined) {
    throw new PdfEngineError('ENCRYPTED_PDF', ENCRYPTED_PDF_MESSAGE);
  }
  return doc;
}

export function stripPdfMetadata(pdfDoc: PDFDocument, NameCtor: typeof PDFName): void {
  for (const fn of ['setTitle', 'setAuthor', 'setSubject', 'setProducer', 'setCreator'] as const)
    pdfDoc[fn]('');
  pdfDoc.setKeywords([]);
  const del = (ref: unknown): void => {
    if (isPdfRef(ref)) pdfDoc.context.delete(ref);
  };
  const metaKey = NameCtor.of('Metadata');
  del(pdfDoc.catalog.get(metaKey));
  pdfDoc.catalog.delete(metaKey);
  if (pdfDoc.context.trailerInfo.Info) {
    del(pdfDoc.context.trailerInfo.Info);
    pdfDoc.context.trailerInfo.Info = undefined;
  }
}

export async function detectPdfSignatures(
  input: Uint8Array | PDFDocument,
): Promise<PdfSignatureDetectionResult> {
  const {
    PDFDict: Dict,
    PDFDocument: Doc,
    PDFHexString,
    PDFName: Name,
    PDFString,
  } = await loadPdfLib();
  const doc =
    input instanceof Uint8Array
      ? await Doc.load(input, { ignoreEncryption: true, updateMetadata: false })
      : input;
  const sig = Name.of('Sig');
  const isSig = (d: PDFDict): boolean =>
    d.get(Name.of('Type')) === sig || d.has(Name.of('ByteRange'));
  const fieldNames = new Set<string>();
  let [sigFields, sigDicts] = [0, 0];

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof Dict)) continue;
    if (obj.get(Name.of('FT')) === sig) {
      sigFields += 1;
      const raw = obj.get(Name.of('T'));
      const name =
        raw instanceof PDFString || raw instanceof PDFHexString ? raw.decodeText().trim() : '';
      if (name) fieldNames.add(name);
      continue;
    }
    const val = obj.get(Name.of('V'));
    if (isSig(obj) || (val instanceof Dict && isSig(val))) sigDicts += 1;
  }
  const signatureCount = Math.max(sigFields, sigDicts);
  return { hasSignatures: signatureCount > 0, signatureCount, fieldNames: [...fieldNames] };
}

export async function stampImageOnPdfPage(
  pdfDoc: PDFDocument,
  page: PDFPage,
  opts: StampImageOptions,
): Promise<PdfStampPlacement> {
  const [{ degrees }, img] = await Promise.all([
    loadPdfLib(),
    embedImg(pdfDoc, opts.bytes, opts.mime),
  ]);
  const p = normalizedVisualRectToPdfPlacement(getPageGeometryFromPdfLibPage(page), opts.rect);
  const { x, y } = p.anchor;
  const rotate = degrees(p.rotateDegrees);
  page.drawImage(img, { x, y, width: p.width, height: p.height, rotate, opacity: opts.opacity });
  return p;
}

export async function stampTextOnPdfPage(
  pdfDoc: PDFDocument,
  page: PDFPage,
  opts: StampTextOptions,
): Promise<StampTextResult> {
  const { degrees, rgb, StandardFonts } = await loadPdfLib();
  const p = normalizedVisualRectToPdfPlacement(getPageGeometryFromPdfLibPage(page), opts.rect);
  const normalizedText = normalizeWinAnsiText(opts.text, { fallback: opts.winAnsiFallback });
  const font = opts.font ?? (await pdfDoc.embedFont(StandardFonts.Helvetica));
  const [r, g, b] = opts.colorRgb ?? [0.06, 0.06, 0.08];
  const size = opts.fontSize ?? clampNumber(p.height * 0.72, 6, 24);
  const { x, y } = p.anchor;
  const [color, rotate, opacity] = [rgb(r, g, b), degrees(p.rotateDegrees), opts.opacity];
  page.drawText(normalizedText.replace(/\n/g, ' '), { x, y, size, font, color, rotate, opacity });
  return { normalizedText, placement: p };
}

export async function buildPdfFromImages(
  pages: readonly PdfImagePageInput[],
  opts: BuildPdfFromImagesOptions = {},
): Promise<Uint8Array> {
  const { PDFDocument: Doc, PDFName: Name } = await loadPdfLib();
  const doc = await Doc.create({ updateMetadata: false });
  for (const [i, p] of pages.entries()) {
    if (opts.shouldCancel?.() || opts.signal?.aborted) throw new Error('PDF export cancelled.');
    const img = await embedImg(doc, p.bytes, p.mime);
    const [pw, ph] = [Math.max(1, p.pageWidthPt), Math.max(1, p.pageHeightPt)];
    let box = { x: 0, y: 0, width: pw, height: ph };
    if (!p.fillPage) {
      const m = Math.max(0, p.marginPt ?? 0);
      const [sw, sh] = [
        Math.max(1, p.imageWidth ?? img.width),
        Math.max(1, p.imageHeight ?? img.height),
      ];
      const s = Math.min(Math.max(1, pw - m * 2) / sw, Math.max(1, ph - m * 2) / sh);
      const [width, height] = [sw * s, sh * s];
      box = { x: (pw - width) * 0.5, y: (ph - height) * 0.5, width, height };
    }
    doc.addPage([pw, ph]).drawImage(img, box);
    opts.onProgress?.(Math.round(((i + 1) / pages.length) * 90));
  }
  stripPdfMetadata(doc, Name);
  const bytes = await doc.save({
    useObjectStreams: opts.useObjectStreams ?? true,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
  opts.onProgress?.(100);
  return bytes;
}
