import type * as PdfLibNs from '@cantoo/pdf-lib';
import type {
  PDFDocument as PdfLibDocument,
  PDFFont as PdfLibFont,
  PDFName as PdfLibName,
  PDFPage as PdfLibPage,
  PDFRef as PdfLibRef,
} from '@cantoo/pdf-lib';
import type { NormalizedBox } from '@suite/core';
import {
  getPageGeometryFromPdfLibPage,
  normalizedVisualRectToPdfPlacement,
  type PdfStampPlacement,
} from './geometry.ts';
import { normalizeWinAnsiText } from './winansi.ts';

export type PdfLibModule = typeof PdfLibNs;

export class PdfEncryptedError extends Error {
  readonly code = 'PDF_ENCRYPTED' as const;

  constructor(
    message = 'This PDF is password-protected or encrypted. Remove encryption before opening it locally.',
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'PdfEncryptedError';
  }
}

export interface PdfSignatureDetectionResult {
  readonly hasSignatures: boolean;
  readonly signatureCount: number;
  readonly fieldNames: readonly string[];
}

export interface StampImageOptions {
  readonly bytes: Uint8Array;
  readonly mime: 'image/png' | 'image/jpeg';
  /** Normalized visual rectangle (0..1, top-left origin) on the rendered page. */
  readonly rect: NormalizedBox;
  readonly opacity?: number;
}

export interface StampTextOptions {
  readonly text: string;
  /** Normalized visual rectangle (0..1, top-left origin) on the rendered page. */
  readonly rect: NormalizedBox;
  readonly fontSize?: number;
  readonly font?: PdfLibFont;
  readonly colorRgb?: readonly [number, number, number];
  readonly opacity?: number;
  readonly winAnsiFallback?: string;
}

export interface StampTextResult {
  readonly normalizedText: string;
  readonly placement: PdfStampPlacement;
}

/**
 * Lazily loads `@cantoo/pdf-lib` on demand.
 */
export async function loadPdfLib(): Promise<PdfLibModule> {
  return import('@cantoo/pdf-lib');
}

/**
 * Loads a PDF via `@cantoo/pdf-lib` with encryption checks enabled, throwing `PdfEncryptedError`
 * if the document is encrypted or carries a trailer `/Encrypt` dictionary.
 */
export async function loadUnencryptedPdfDocument(bytes: Uint8Array): Promise<PdfLibDocument> {
  const { PDFDocument } = await loadPdfLib();
  let doc: PdfLibDocument;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(msg)) {
      throw new PdfEncryptedError(undefined, { cause: error });
    }
    throw error;
  }

  if (doc.isEncrypted || doc.context.trailerInfo.Encrypt !== undefined) {
    throw new PdfEncryptedError();
  }
  return doc;
}

function isPdfRef(value: unknown): value is PdfLibRef {
  return (
    typeof value === 'object' &&
    value !== null &&
    'objectNumber' in value &&
    'generationNumber' in value &&
    typeof value.objectNumber === 'number'
  );
}

/**
 * Strips PDF Info dictionary metadata, trailer Info reference, and catalog XMP Metadata stream,
 * removing the underlying indirect objects from the PDF context so no orphaned bytes survive save.
 */
export function stripPdfMetadata(pdfDoc: PdfLibDocument, PDFName: typeof PdfLibName): void {
  pdfDoc.setTitle('');
  pdfDoc.setAuthor('');
  pdfDoc.setSubject('');
  pdfDoc.setKeywords([]);
  pdfDoc.setProducer('');
  pdfDoc.setCreator('');
  const metadataKey = PDFName.of('Metadata');
  const metadataRef = pdfDoc.catalog.get(metadataKey);
  pdfDoc.catalog.delete(metadataKey);
  if (isPdfRef(metadataRef)) {
    pdfDoc.context.delete(metadataRef);
  }
  const infoRef = pdfDoc.context.trailerInfo.Info;
  if (infoRef) {
    pdfDoc.context.trailerInfo.Info = undefined;
    if (isPdfRef(infoRef)) {
      pdfDoc.context.delete(infoRef);
    }
  }
}

/**
 * Inspects a PDF (`Uint8Array` or loaded `PDFDocument`) for digital signatures (`/FT /Sig`
 * AcroForm fields or `/Type /Sig` signature dictionaries).
 */
export async function detectPdfSignatures(
  input: Uint8Array | PdfLibDocument,
): Promise<PdfSignatureDetectionResult> {
  const { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } = await loadPdfLib();
  const doc =
    input instanceof Uint8Array
      ? await PDFDocument.load(input, { ignoreEncryption: true, updateMetadata: false })
      : input;

  const ftKey = PDFName.of('FT');
  const sigName = PDFName.of('Sig');
  const typeKey = PDFName.of('Type');
  const nameKey = PDFName.of('T');
  const valueKey = PDFName.of('V');
  const byteRangeKey = PDFName.of('ByteRange');

  const fieldNames = new Set<string>();
  let sigFieldCount = 0;
  let standaloneSigDictCount = 0;

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;

    const ft = obj.get(ftKey);
    if (ft === sigName) {
      sigFieldCount += 1;
      const rawName = obj.get(nameKey);
      if (rawName instanceof PDFString || rawName instanceof PDFHexString) {
        const decoded = rawName.decodeText().trim();
        if (decoded.length > 0) {
          fieldNames.add(decoded);
        }
      }
      continue;
    }

    const type = obj.get(typeKey);
    if (type === sigName || obj.has(byteRangeKey)) {
      standaloneSigDictCount += 1;
    } else if (obj.get(valueKey) instanceof PDFDict) {
      const valueDict = obj.get(valueKey);
      if (
        valueDict instanceof PDFDict &&
        (valueDict.get(typeKey) === sigName || valueDict.has(byteRangeKey))
      ) {
        standaloneSigDictCount += 1;
      }
    }
  }

  const signatureCount = Math.max(sigFieldCount, standaloneSigDictCount);
  return {
    hasSignatures: signatureCount > 0,
    signatureCount,
    fieldNames: [...fieldNames],
  };
}

/**
 * Stamps a PNG or JPEG image (e.g. ink signature or checkmark bitmap) onto a PDF page using
 * normalized visual coordinates while honoring CropBox offsets and `/Rotate` (0°/90°/180°/270°).
 */
export async function stampImageOnPdfPage(
  pdfDoc: PdfLibDocument,
  page: PdfLibPage,
  options: StampImageOptions,
): Promise<PdfStampPlacement> {
  const { degrees } = await loadPdfLib();
  const geometry = getPageGeometryFromPdfLibPage(page);
  const placement = normalizedVisualRectToPdfPlacement(geometry, options.rect);
  const embedded =
    options.mime === 'image/png'
      ? await pdfDoc.embedPng(options.bytes)
      : await pdfDoc.embedJpg(options.bytes);

  page.drawImage(embedded, {
    x: placement.anchor.x,
    y: placement.anchor.y,
    width: placement.width,
    height: placement.height,
    rotate: degrees(placement.rotateDegrees),
    opacity: options.opacity,
  });

  return placement;
}

/**
 * Stamps deterministic WinAnsi-normalized text onto a PDF page using normalized visual
 * coordinates while honoring CropBox offsets and `/Rotate` (0°/90°/180°/270°).
 */
export async function stampTextOnPdfPage(
  pdfDoc: PdfLibDocument,
  page: PdfLibPage,
  options: StampTextOptions,
): Promise<StampTextResult> {
  const { degrees, rgb, StandardFonts } = await loadPdfLib();
  const geometry = getPageGeometryFromPdfLibPage(page);
  const placement = normalizedVisualRectToPdfPlacement(geometry, options.rect);
  const normalizedText = normalizeWinAnsiText(options.text, {
    fallback: options.winAnsiFallback,
  });

  const font = options.font ?? (await pdfDoc.embedFont(StandardFonts.Helvetica));
  const fontSize = options.fontSize ?? Math.max(6, Math.min(24, placement.height * 0.72));
  const [r, g, b] = options.colorRgb ?? [0.06, 0.06, 0.08];

  page.drawText(normalizedText.replace(/\n/g, ' '), {
    x: placement.anchor.x,
    y: placement.anchor.y,
    size: fontSize,
    font,
    color: rgb(r, g, b),
    rotate: degrees(placement.rotateDegrees),
    opacity: options.opacity,
  });

  return { normalizedText, placement };
}
