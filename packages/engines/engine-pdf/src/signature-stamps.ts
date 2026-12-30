import {
  canvasToBlob,
  clampNumber,
  loadHtmlImage,
  paintQuadraticBezierStrokes,
  releaseCanvas,
  SIGNATURE_INK_STYLES,
  stripPngMetadata,
  TYPED_SIGNATURE_FONT_STACK,
  type InkStroke,
  type NormalizedBox,
  type SignatureInkColor,
} from '@tools/core';
import { getPageGeometryFromPdfLibPage, type PdfPageGeometry } from './geometry.ts';
import { createMultiDocPdfRasterizer, renderPdfPageToBlob } from './pdfjs-runner.ts';
import {
  detectPdfSignatures,
  loadPdfLib,
  loadUnencryptedPdfDocument,
  stampImageOnPdfPage,
  stampTextOnPdfPage,
  stripPdfMetadata,
  type PdfSignatureDetectionResult,
} from './pdflib-helpers.ts';

export type { InkPoint, InkStroke, SignatureInkColor, SignatureInkStyle } from '@tools/core';
export { SIGNATURE_INK_STYLES, TYPED_SIGNATURE_FONT_STACK, paintQuadraticBezierStrokes };

export type InkStrokeBounds = {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly width: number;
  readonly height: number;
};
export type RenderedSignatureAsset = {
  readonly bytes: Uint8Array;
  readonly mime: 'image/png';
  readonly width: number;
  readonly height: number;
  readonly aspectRatio: number;
};
export type SignatureDatePreset = 'iso' | 'us' | 'eu' | 'long';
type PdfStampBase = {
  readonly id: string;
  readonly pageIndex: number;
  readonly rect: NormalizedBox;
  readonly opacity?: number;
};
export type PdfImageStamp = PdfStampBase & {
  readonly kind: 'image';
  readonly imageBytes: Uint8Array;
  readonly mime: 'image/png' | 'image/jpeg';
};
export type PdfTextStamp = PdfStampBase & {
  readonly kind: 'text';
  readonly text: string;
  readonly fontSize?: number;
  readonly colorRgb?: readonly [number, number, number];
};
export type PdfPageStamp = PdfImageStamp | PdfTextStamp;
export type PdfFlattenMode = 'none' | 'signed-pages' | 'all-pages';
export type RasterizedStampedPage = {
  readonly bytes: Uint8Array;
  readonly mime: 'image/png' | 'image/jpeg';
  readonly widthPt: number;
  readonly heightPt: number;
};
export type StampedPageRasterizer = (
  stampedPdfBytes: Uint8Array,
  pageIndex: number,
  options: { readonly isMobile: boolean; readonly dpi: number },
) => Promise<RasterizedStampedPage>;
export type ExportStampedPdfOptions = {
  readonly flattenMode?: PdfFlattenMode;
  readonly stripMetadata?: boolean;
  readonly isMobile?: boolean;
  readonly rasterDpi?: number;
  readonly rasterizePage?: StampedPageRasterizer;
  readonly onProgress?: (progress: number) => void;
  readonly shouldCancel?: () => boolean;
  readonly signal?: AbortSignal;
};
export type PdfDocumentInspection = {
  readonly pageCount: number;
  readonly signatures: PdfSignatureDetectionResult;
  readonly pageGeometries: readonly PdfPageGeometry[];
};

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

export function formatStampDate(date: Date, preset: SignatureDatePreset): string {
  const [y, m, dNum] = [
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, '0'),
    date.getDate(),
  ];
  const d = String(dNum).padStart(2, '0');
  if (preset === 'us') return `${m}/${d}/${y}`;
  if (preset === 'eu') return `${d}/${m}/${y}`;
  if (preset === 'long') return `${MONTHS[date.getMonth()] ?? 'Jan'} ${dNum}, ${y}`;
  return `${y}-${m}-${d}`;
}

export function computeInkStrokesBounds(strokes: readonly InkStroke[]): InkStrokeBounds | null {
  const pts = strokes.flat();
  if (pts.length === 0) return null;
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of pts) {
    [minX, minY, maxX, maxY] = [
      Math.min(minX, x),
      Math.min(minY, y),
      Math.max(maxX, x),
      Math.max(maxY, y),
    ];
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
  if (!blob) throw new Error('Could not encode signature PNG.');
  return stripPngMetadata(new Uint8Array(await blob.arrayBuffer()));
}

async function withOffscreenCanvas<T>(
  width: number,
  height: number,
  fn: (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D | null) => Promise<T> | T,
): Promise<T> {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  try {
    return await fn(canvas, canvas.getContext('2d'));
  } finally {
    releaseCanvas(canvas);
  }
}

const renderAsset = (
  w: number,
  h: number,
  op: string,
  draw: (ctx: CanvasRenderingContext2D) => void,
): Promise<RenderedSignatureAsset> =>
  withOffscreenCanvas(w, h, async (c, ctx) => {
    if (!ctx) throw new Error(`Canvas 2D unavailable for ${op}.`);
    draw(ctx);
    const bytes = await canvasToPngBytes(c);
    return { bytes, mime: 'image/png', width: w, height: h, aspectRatio: w / Math.max(1, h) };
  });

export async function renderInkSignatureToPng(
  strokes: readonly InkStroke[],
  opts: {
    readonly color?: SignatureInkColor;
    readonly lineWidth?: number;
    readonly scale?: number;
    readonly padding?: number;
  } = {},
): Promise<RenderedSignatureAsset | null> {
  const b = computeInkStrokesBounds(strokes);
  if (!b) return null;
  const [scale, pad] = [opts.scale ?? 3, opts.padding ?? 12];
  const w = Math.max(1, Math.round(Math.max(24, b.width + pad * 2) * scale));
  const h = Math.max(1, Math.round(Math.max(16, b.height + pad * 2) * scale));
  return renderAsset(w, h, 'ink signature rendering', (ctx) =>
    paintQuadraticBezierStrokes(ctx, strokes, {
      color: opts.color ?? 'black',
      lineWidth: opts.lineWidth ?? 2.8,
      offsetX: b.minX - pad,
      offsetY: b.minY - pad,
      scale,
    }),
  );
}

export async function renderTypedSignatureToPng(
  rawText: string,
  opts: {
    readonly color?: SignatureInkColor;
    readonly scale?: number;
    readonly fontSizePx?: number;
    readonly fontFamily?: string;
  } = {},
): Promise<RenderedSignatureAsset | null> {
  const text = rawText.trim();
  if (!text) return null;
  const [scale, size] = [opts.scale ?? 3, opts.fontSizePx ?? 54];
  const font = `italic 500 ${size}px ${opts.fontFamily ?? TYPED_SIGNATURE_FONT_STACK}`;
  const textW = await withOffscreenCanvas(16, 16, (_, ctx) => {
    if (ctx) ctx.font = font;
    const w = ctx ? ctx.measureText(text).width : 0;
    return Number.isFinite(w) && w > 0 ? w : Math.max(80, text.length * size * 0.62);
  });
  const padX = Math.round(size * 0.45);
  const lw = clampNumber(Math.ceil(textW + padX * 2), 120, 960);
  const lh = Math.ceil(size * 1.55 + Math.round(size * 0.35));
  const [w, h] = [Math.max(1, Math.round(lw * scale)), Math.max(1, Math.round(lh * scale))];
  return renderAsset(w, h, 'typed signature rendering', (ctx) => {
    ctx.scale(scale, scale);
    ctx.font = font;
    ctx.fillStyle = SIGNATURE_INK_STYLES[opts.color ?? 'black'].css;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(text, lw / 2, lh / 2 + size * 0.04, lw - padX);
  });
}

export async function reencodeSignatureImageToCleanPng(
  source: Blob,
  opts: { readonly maxEdgePx?: number } = {},
): Promise<RenderedSignatureAsset> {
  const maxE = opts.maxEdgePx ?? 1600;
  const url = URL.createObjectURL(source);
  try {
    const img = await loadHtmlImage(url);
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      throw new Error('Could not decode signature image.');
    }
    const s = Math.min(1, maxE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * s));
    const h = Math.max(1, Math.round(img.naturalHeight * s));
    return await renderAsset(w, h, 'image signature re-encoding', (ctx) => {
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function inspectPdfDocument(bytes: Uint8Array): Promise<PdfDocumentInspection> {
  const doc = await loadUnencryptedPdfDocument(bytes);
  return {
    pageCount: doc.getPageCount(),
    signatures: await detectPdfSignatures(doc),
    pageGeometries: doc.getPages().map(getPageGeometryFromPdfLibPage),
  };
}

export const renderSinglePdfPagePreview = (
  pdfBytes: Uint8Array,
  pageIndex: number,
  opts: { readonly maxWidthPx?: number; readonly signal?: AbortSignal } = {},
): Promise<{ readonly blob: Blob; readonly width: number; readonly height: number } | null> =>
  renderPdfPageToBlob(pdfBytes, pageIndex + 1, {
    maxWidthPx: opts.maxWidthPx ?? 1120,
    background: '#ffffff',
    mime: 'image/png',
    signal: opts.signal,
  });

export async function applyStampsAndExportPdf(
  pdfBytes: Uint8Array,
  stamps: readonly PdfPageStamp[],
  opts: ExportStampedPdfOptions = {},
): Promise<Uint8Array> {
  const { PDFDocument, PDFName } = await loadPdfLib();
  const working = await loadUnencryptedPdfDocument(pdfBytes);
  const pageCount = working.getPageCount();
  const stamped = new Set<number>();
  const checkCancel = (): void => {
    if (opts.shouldCancel?.() || opts.signal?.aborted)
      throw new Error('PDF signing export cancelled.');
  };
  const saveDoc = (doc: typeof working): Promise<Uint8Array> => {
    if (opts.stripMetadata !== false) stripPdfMetadata(doc, PDFName);
    return doc.save({ updateFieldAppearances: false });
  };

  for (const s of stamps) {
    checkCancel();
    if (s.pageIndex < 0 || s.pageIndex >= pageCount) continue;
    const page = working.getPage(s.pageIndex);
    if (s.kind === 'image')
      await stampImageOnPdfPage(working, page, {
        bytes: s.imageBytes,
        mime: s.mime,
        rect: s.rect,
        opacity: s.opacity,
      });
    else await stampTextOnPdfPage(working, page, s);
    stamped.add(s.pageIndex);
  }

  const mode = opts.flattenMode ?? 'signed-pages';
  const flattenAll = mode === 'all-pages';
  const shouldFlatten = (i: number): boolean =>
    flattenAll || (mode === 'signed-pages' && stamped.has(i));
  if (pageCount === 0 || (!flattenAll && (mode !== 'signed-pages' || stamped.size === 0))) {
    opts.onProgress?.(100);
    return saveDoc(working);
  }

  const stampedBytes = await working.save({ updateFieldAppearances: false });
  const [srcDoc, outDoc, browserRaster] = await Promise.all([
    loadUnencryptedPdfDocument(pdfBytes),
    PDFDocument.create(),
    opts.rasterizePage ? Promise.resolve(null) : createMultiDocPdfRasterizer(opts.signal),
  ]);
  const rOpts = { isMobile: opts.isMobile ?? false, dpi: opts.rasterDpi ?? 180 };
  const rasterize = async (i: number): Promise<RasterizedStampedPage> => {
    if (opts.rasterizePage) return opts.rasterizePage(stampedBytes, i, rOpts);
    if (!browserRaster) throw new Error('PDF rasterizer unavailable.');
    return browserRaster.withRasterizedPage(
      'stamped',
      stampedBytes,
      i + 1,
      { ...rOpts, signal: opts.signal },
      async (res) => {
        const bytes = await canvasToPngBytes(res.canvas);
        return { bytes, mime: 'image/png', widthPt: res.baseWidthPt, heightPt: res.baseHeightPt };
      },
    );
  };

  try {
    for (let i = 0; i < pageCount; i += 1) {
      checkCancel();
      if (shouldFlatten(i)) {
        const r = await rasterize(i);
        const img = await (r.mime === 'image/png'
          ? outDoc.embedPng(r.bytes)
          : outDoc.embedJpg(r.bytes));
        outDoc
          .addPage([r.widthPt, r.heightPt])
          .drawImage(img, { x: 0, y: 0, width: r.widthPt, height: r.heightPt });
      } else {
        const [copied] = await outDoc.copyPages(srcDoc, [i]);
        if (copied) outDoc.addPage(copied);
      }
      opts.onProgress?.(Math.round(((i + 1) / Math.max(1, pageCount)) * 100));
    }
    return await saveDoc(outDoc);
  } finally {
    await browserRaster?.cleanup();
  }
}
