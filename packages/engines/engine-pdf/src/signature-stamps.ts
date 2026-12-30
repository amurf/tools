import {
  canvasToBlob,
  loadHtmlImage,
  paintQuadraticBezierStrokes,
  releaseCanvas,
  SIGNATURE_INK_STYLES,
  stripPngMetadata,
  TYPED_SIGNATURE_FONT_STACK,
  type InkPoint,
  type InkStroke,
  type NormalizedBox,
  type SignatureInkColor,
  type SignatureInkStyle,
} from '@suite/core';
import { getPageGeometryFromPdfLibPage, type PdfPageGeometry } from './geometry.ts';
import {
  computePdfRasterScale,
  createEphemeralPdfSession,
  renderPdfPageToBlob,
} from './pdfjs-runner.ts';
import {
  detectPdfSignatures,
  loadPdfLib,
  loadUnencryptedPdfDocument,
  stampImageOnPdfPage,
  stampTextOnPdfPage,
  stripPdfMetadata,
  type PdfSignatureDetectionResult,
} from './pdflib-helpers.ts';

export {
  SIGNATURE_INK_STYLES,
  TYPED_SIGNATURE_FONT_STACK,
  paintQuadraticBezierStrokes,
  type InkPoint,
  type InkStroke,
  type SignatureInkColor,
  type SignatureInkStyle,
};

export interface InkStrokeBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly width: number;
  readonly height: number;
}

export interface RenderedSignatureAsset {
  readonly bytes: Uint8Array;
  readonly mime: 'image/png';
  readonly width: number;
  readonly height: number;
  readonly aspectRatio: number;
}

export type SignatureDatePreset = 'iso' | 'us' | 'eu' | 'long';

export interface PdfImageStamp {
  readonly id: string;
  readonly kind: 'image';
  readonly pageIndex: number;
  readonly rect: NormalizedBox;
  readonly imageBytes: Uint8Array;
  readonly mime: 'image/png' | 'image/jpeg';
  readonly opacity?: number;
}

export interface PdfTextStamp {
  readonly id: string;
  readonly kind: 'text';
  readonly pageIndex: number;
  readonly rect: NormalizedBox;
  readonly text: string;
  readonly fontSize?: number;
  readonly colorRgb?: readonly [number, number, number];
  readonly opacity?: number;
}

export type PdfPageStamp = PdfImageStamp | PdfTextStamp;

export type PdfFlattenMode = 'none' | 'signed-pages' | 'all-pages';

export interface RasterizedStampedPage {
  readonly bytes: Uint8Array;
  readonly mime: 'image/png' | 'image/jpeg';
  readonly widthPt: number;
  readonly heightPt: number;
}

export type StampedPageRasterizer = (
  stampedPdfBytes: Uint8Array,
  pageIndex: number,
  options: { readonly isMobile: boolean; readonly dpi: number },
) => Promise<RasterizedStampedPage>;

export interface ExportStampedPdfOptions {
  readonly flattenMode?: PdfFlattenMode;
  readonly stripMetadata?: boolean;
  readonly isMobile?: boolean;
  readonly rasterDpi?: number;
  readonly rasterizePage?: StampedPageRasterizer;
  readonly onProgress?: (progress: number) => void;
  readonly shouldCancel?: () => boolean;
  readonly signal?: AbortSignal;
}

export interface PdfDocumentInspection {
  readonly pageCount: number;
  readonly signatures: PdfSignatureDetectionResult;
  readonly pageGeometries: readonly PdfPageGeometry[];
}

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * Formats a calendar date deterministically for date stamps without locale drift.
 */
export function formatStampDate(date: Date, preset: SignatureDatePreset): string {
  const year = String(date.getFullYear());
  const monthNum = date.getMonth() + 1;
  const monthPad = String(monthNum).padStart(2, '0');
  const dayNum = date.getDate();
  const dayPad = String(dayNum).padStart(2, '0');

  switch (preset) {
    case 'iso':
      return `${year}-${monthPad}-${dayPad}`;
    case 'us':
      return `${monthPad}/${dayPad}/${year}`;
    case 'eu':
      return `${dayPad}/${monthPad}/${year}`;
    case 'long':
      return `${MONTH_SHORT_NAMES[date.getMonth()] ?? 'Jan'} ${dayNum}, ${year}`;
    default:
      return `${year}-${monthPad}-${dayPad}`;
  }
}

/**
 * Computes the tight bounding box across a list of ink strokes, or null when empty.
 */
export function computeInkStrokesBounds(strokes: readonly InkStroke[]): InkStrokeBounds | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let count = 0;

  for (const stroke of strokes) {
    for (const pt of stroke) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
      count += 1;
    }
  }

  if (count === 0) {
    return null;
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await canvasToBlob(canvas, 'image/png');
  if (!blob) {
    throw new Error('Could not encode signature PNG.');
  }
  return stripPngMetadata(new Uint8Array(await blob.arrayBuffer()));
}

/**
 * Renders smooth quadratic Bézier ink strokes onto a crisp high-DPI transparent PNG.
 * Reusable across `/sign` and `/fill`.
 */
export async function renderInkSignatureToPng(
  strokes: readonly InkStroke[],
  options: {
    readonly color?: SignatureInkColor;
    readonly lineWidth?: number;
    readonly scale?: number;
    readonly padding?: number;
  } = {},
): Promise<RenderedSignatureAsset | null> {
  const bounds = computeInkStrokesBounds(strokes);
  if (!bounds) {
    return null;
  }

  const scale = options.scale ?? 3;
  const padding = options.padding ?? 12;
  const logicalW = Math.max(24, bounds.width + padding * 2);
  const logicalH = Math.max(16, bounds.height + padding * 2);
  const width = Math.max(1, Math.round(logicalW * scale));
  const height = Math.max(1, Math.round(logicalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D unavailable for ink signature rendering.');
    }
    paintQuadraticBezierStrokes(ctx, strokes, {
      color: options.color ?? 'black',
      lineWidth: options.lineWidth ?? 2.8,
      offsetX: bounds.minX - padding,
      offsetY: bounds.minY - padding,
      scale,
    });
    const bytes = await canvasToPngBytes(canvas);
    return {
      bytes,
      mime: 'image/png',
      width,
      height,
      aspectRatio: width / Math.max(1, height),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Renders a typed cursive/italic signature onto a 3x transparent offscreen canvas PNG.
 * Zero external fonts and zero `@pdf-lib/fontkit`. Reusable across `/sign` and `/fill`.
 */
export async function renderTypedSignatureToPng(
  rawText: string,
  options: {
    readonly color?: SignatureInkColor;
    readonly scale?: number;
    readonly fontSizePx?: number;
    readonly fontFamily?: string;
  } = {},
): Promise<RenderedSignatureAsset | null> {
  const text = rawText.trim();
  if (text.length === 0) {
    return null;
  }

  const scale = options.scale ?? 3;
  const fontSize = options.fontSizePx ?? 54;
  const fontFamily = options.fontFamily ?? TYPED_SIGNATURE_FONT_STACK;
  const fontSpec = `italic 500 ${fontSize}px ${fontFamily}`;
  const colorStyle = SIGNATURE_INK_STYLES[options.color ?? 'black'];

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = 16;
  measureCanvas.height = 16;
  let textWidth = Math.max(80, text.length * fontSize * 0.62);
  try {
    const mCtx = measureCanvas.getContext('2d');
    if (mCtx) {
      mCtx.font = fontSpec;
      const metrics = mCtx.measureText(text);
      if (Number.isFinite(metrics.width) && metrics.width > 0) {
        textWidth = metrics.width;
      }
    }
  } finally {
    measureCanvas.width = 0;
    measureCanvas.height = 0;
  }

  const padX = Math.round(fontSize * 0.45);
  const padY = Math.round(fontSize * 0.35);
  const logicalW = Math.min(960, Math.max(120, Math.ceil(textWidth + padX * 2)));
  const logicalH = Math.ceil(fontSize * 1.55 + padY);
  const width = Math.max(1, Math.round(logicalW * scale));
  const height = Math.max(1, Math.round(logicalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D unavailable for typed signature rendering.');
    }
    ctx.scale(scale, scale);
    ctx.font = fontSpec;
    ctx.fillStyle = colorStyle.css;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(text, logicalW / 2, logicalH / 2 + fontSize * 0.04, logicalW - padX);

    const bytes = await canvasToPngBytes(canvas);
    return {
      bytes,
      mime: 'image/png',
      width,
      height,
      aspectRatio: width / Math.max(1, height),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Re-encodes an uploaded signature image through an offscreen canvas into a clean,
 * EXIF/metadata-free transparent PNG. Immediately releases canvas and ObjectURL.
 */
export async function reencodeSignatureImageToCleanPng(
  source: Blob,
  options: { readonly maxEdgePx?: number } = {},
): Promise<RenderedSignatureAsset> {
  const maxEdgePx = options.maxEdgePx ?? 1600;
  const url = URL.createObjectURL(source);
  try {
    const img = await loadHtmlImage(url);
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      throw new Error('Could not decode signature image.');
    }
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    const scale = longest > maxEdgePx ? maxEdgePx / longest : 1;
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2D unavailable for image signature re-encoding.');
      }
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const bytes = await canvasToPngBytes(canvas);
      return {
        bytes,
        mime: 'image/png',
        width,
        height,
        aspectRatio: width / Math.max(1, height),
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Inspects a PDF for encryption, page count, CropBox+/Rotate geometries, and existing
 * cryptographic signatures (`/Sig` or `/ByteRange`). Throws `PdfEncryptedError` on encrypted PDFs.
 */
export async function inspectPdfDocument(bytes: Uint8Array): Promise<PdfDocumentInspection> {
  const doc = await loadUnencryptedPdfDocument(bytes);
  const signatures = await detectPdfSignatures(doc);
  const pageGeometries = doc.getPages().map((page) => getPageGeometryFromPdfLibPage(page));
  return {
    pageCount: doc.getPageCount(),
    signatures,
    pageGeometries,
  };
}

/**
 * Renders a single 0-based PDF page to a `#ffffff`-backed PNG preview Blob via an ephemeral
 * `pdfjs-dist` worker.
 */
export async function renderSinglePdfPagePreview(
  pdfBytes: Uint8Array,
  pageIndex: number,
  options: { readonly maxWidthPx?: number; readonly signal?: AbortSignal } = {},
): Promise<{ readonly blob: Blob; readonly width: number; readonly height: number } | null> {
  return renderPdfPageToBlob(pdfBytes, pageIndex + 1, {
    maxWidthPx: options.maxWidthPx ?? 1120,
    background: '#ffffff',
    mime: 'image/png',
    signal: options.signal,
  });
}

async function createBrowserStampedPageRasterizer(
  stampedPdfBytes: Uint8Array,
  signal?: AbortSignal,
): Promise<{
  readonly rasterize: StampedPageRasterizer;
  readonly cleanup: () => Promise<void>;
}> {
  const session = await createEphemeralPdfSession(signal);
  let openedPdf: Awaited<ReturnType<typeof session.openDocument>['promise']> | null = null;

  const rasterize: StampedPageRasterizer = async (_bytes, pageIndex, opts) => {
    openedPdf ??= await session.openDocument(stampedPdfBytes).promise;
    const page = await openedPdf.getPage(pageIndex + 1);
    const baseVp = page.getViewport({ scale: 1 });
    const scale = computePdfRasterScale(baseVp.width, baseVp.height, opts.isMobile, opts.dpi);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2D unavailable for PDF page flattening.');
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport, background: '#ffffff' }).promise;
      const bytes = await canvasToPngBytes(canvas);
      return {
        bytes,
        mime: 'image/png',
        widthPt: baseVp.width,
        heightPt: baseVp.height,
      };
    } finally {
      releaseCanvas(canvas);
      page.cleanup();
    }
  };

  async function cleanup(): Promise<void> {
    openedPdf = null;
    await session.destroy();
  }

  return { rasterize, cleanup };
}

/**
 * Stamps image/text annotations onto a PDF honoring CropBox + `/Rotate`, optionally
 * rasterize-flattening only signed pages (`signed-pages`, default) or all pages (`all-pages`),
 * and stripping PDF Info + XMP metadata by default.
 */
export async function applyStampsAndExportPdf(
  pdfBytes: Uint8Array,
  stamps: readonly PdfPageStamp[],
  options: ExportStampedPdfOptions = {},
): Promise<Uint8Array> {
  const { PDFDocument, PDFName } = await loadPdfLib();
  const workingDoc = await loadUnencryptedPdfDocument(pdfBytes);
  const pageCount = workingDoc.getPageCount();
  const stampedPageSet = new Set<number>();

  for (const stamp of stamps) {
    if (options.shouldCancel?.() || options.signal?.aborted) {
      throw new Error('PDF signing export cancelled.');
    }
    if (stamp.pageIndex < 0 || stamp.pageIndex >= pageCount) continue;
    const page = workingDoc.getPage(stamp.pageIndex);
    if (stamp.kind === 'image') {
      await stampImageOnPdfPage(workingDoc, page, {
        bytes: stamp.imageBytes,
        mime: stamp.mime,
        rect: stamp.rect,
        opacity: stamp.opacity,
      });
    } else {
      await stampTextOnPdfPage(workingDoc, page, {
        text: stamp.text,
        rect: stamp.rect,
        fontSize: stamp.fontSize,
        colorRgb: stamp.colorRgb,
        opacity: stamp.opacity,
      });
    }
    stampedPageSet.add(stamp.pageIndex);
  }

  const flattenMode: PdfFlattenMode = options.flattenMode ?? 'signed-pages';
  const pagesToFlatten = new Set<number>();
  if (flattenMode === 'all-pages') {
    for (let i = 0; i < pageCount; i++) {
      pagesToFlatten.add(i);
    }
  } else if (flattenMode === 'signed-pages') {
    for (const idx of stampedPageSet) {
      pagesToFlatten.add(idx);
    }
  }

  if (pagesToFlatten.size === 0) {
    if (options.stripMetadata !== false) {
      stripPdfMetadata(workingDoc, PDFName);
    }
    options.onProgress?.(100);
    return workingDoc.save({ updateFieldAppearances: false });
  }

  // Save the stamped intermediate PDF so rasterization captures exact CropBox + /Rotate visual output
  const stampedIntermediateBytes = await workingDoc.save({ updateFieldAppearances: false });
  const sourceVectorDoc = await loadUnencryptedPdfDocument(pdfBytes);
  const outDoc = await PDFDocument.create();

  const browserRasterizer = options.rasterizePage
    ? null
    : await createBrowserStampedPageRasterizer(stampedIntermediateBytes, options.signal);
  const rasterizeFn = options.rasterizePage ?? browserRasterizer?.rasterize;

  const dpi = options.rasterDpi ?? 180;
  const isMobile = options.isMobile ?? false;
  const total = Math.max(1, pageCount);

  try {
    for (let i = 0; i < pageCount; i++) {
      if (options.shouldCancel?.() || options.signal?.aborted) {
        throw new Error('PDF signing export cancelled.');
      }

      if (pagesToFlatten.has(i) && rasterizeFn) {
        const raster = await rasterizeFn(stampedIntermediateBytes, i, { isMobile, dpi });
        const embedded =
          raster.mime === 'image/png'
            ? await outDoc.embedPng(raster.bytes)
            : await outDoc.embedJpg(raster.bytes);
        const flatPage = outDoc.addPage([raster.widthPt, raster.heightPt]);
        flatPage.drawImage(embedded, {
          x: 0,
          y: 0,
          width: raster.widthPt,
          height: raster.heightPt,
        });
      } else {
        const [copied] = await outDoc.copyPages(sourceVectorDoc, [i]);
        if (copied) {
          outDoc.addPage(copied);
        }
      }

      options.onProgress?.(Math.round(((i + 1) / total) * 100));
    }

    if (options.stripMetadata !== false) {
      stripPdfMetadata(outDoc, PDFName);
    }

    return await outDoc.save({ updateFieldAppearances: false });
  } finally {
    if (browserRasterizer) {
      await browserRasterizer.cleanup();
    }
  }
}
