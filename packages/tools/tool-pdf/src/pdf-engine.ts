import {
  loadHtmlImage,
  rotateClockwise90,
  rotateNormalizedBox90,
  toExactArrayBuffer,
  type QuarterTurnDegrees,
} from '@suite/core';

export interface PdfSourceAsset {
  readonly id: string;
  readonly name: string;
  readonly kind: 'pdf' | 'jpeg' | 'png';
  readonly bytes: Uint8Array;
}

export interface RedactionBox {
  readonly id: string;
  readonly x: number; // 0..1 normalized in visual (post-rotation) page coordinates
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PdfPageItem {
  readonly id: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly sourceKind: 'pdf' | 'jpeg' | 'png';
  /** 0-based page index inside the source PDF (0 for images). */
  readonly sourcePageIndex: number;
  /** Additional clockwise rotation in degrees applied by the user. */
  readonly rotation: 0 | 90 | 180 | 270;
  readonly selected: boolean;
  readonly redactions: readonly RedactionBox[];
}

export interface RasterizedPageImage {
  readonly bytes: Uint8Array;
  readonly mime: 'image/png' | 'image/jpeg';
  readonly widthPt: number;
  readonly heightPt: number;
}

export type PageRasterizer = (
  asset: PdfSourceAsset,
  pageItem: PdfPageItem,
  options: { readonly isMobile: boolean; readonly dpi: number },
) => Promise<RasterizedPageImage>;

export interface ExportPdfOptions {
  readonly stripMetadata?: boolean;
  readonly flattenAllPages?: boolean;
  readonly isMobile?: boolean;
  readonly rasterDpi?: number;
  readonly rasterizePage?: PageRasterizer;
  readonly onProgress?: (progress: number) => void;
  readonly shouldCancel?: () => boolean;
  readonly signal?: AbortSignal;
}

const MAX_THUMBNAIL_PIXELS = 500_000; // <= 0.5 MP per SPEC §2.1 & §5.1

export function rotatePageDegrees(current: QuarterTurnDegrees): QuarterTurnDegrees {
  return rotateClockwise90(current);
}

/**
 * Rotates a normalized redaction box 90° clockwise so it stays aligned with rotated page content.
 */
export function rotateRedactionBoxClockwise(box: RedactionBox): RedactionBox {
  return {
    id: box.id,
    ...rotateNormalizedBox90(box),
  };
}

export function movePageItem<T>(list: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    fromIndex >= list.length ||
    toIndex < 0 ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return [...list];
  }
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  if (moved !== undefined) {
    next.splice(toIndex, 0, moved);
  }
  return next;
}

export function computeThumbnailScale(pageWidthPt: number, pageHeightPt: number): number {
  const area = Math.max(1, pageWidthPt * pageHeightPt);
  const maxScaleForArea = Math.sqrt(MAX_THUMBNAIL_PIXELS / area);
  return Math.max(0.15, Math.min(1.0, maxScaleForArea));
}

export function computeRasterScale(
  pageWidthPt: number,
  pageHeightPt: number,
  isMobile: boolean,
  targetDpi = 150,
): number {
  const desiredScale = targetDpi / 72;
  if (!isMobile) {
    return desiredScale;
  }
  const maxPixels = 16_000_000; // <= 16 MP mobile Safari limit
  const area = Math.max(1, pageWidthPt * pageHeightPt);
  const maxMobileScale = Math.sqrt(maxPixels / area);
  return Math.max(0.5, Math.min(desiredScale, maxMobileScale));
}

async function loadPdfJs() {
  const [pdfjs, workerMod] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    import('@suite/engine-pdf').catch(() => null),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  return pdfjs;
}

export async function getPdfPageCount(pdfBytes: Uint8Array): Promise<number> {
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  let doc: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: false, updateMetadata: false });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(msg)) {
      throw new Error(
        'This PDF is password-protected or encrypted. Remove encryption before opening it locally.',
        { cause: error },
      );
    }
    throw error;
  }
  if (doc.isEncrypted || doc.context.trailerInfo.Encrypt !== undefined) {
    throw new Error(
      'This PDF is password-protected or encrypted. Remove encryption before opening it locally.',
    );
  }
  return doc.getPageCount();
}

async function createEphemeralPdfSession(signal?: AbortSignal) {
  const pdfjs = await loadPdfJs();
  const worker = new pdfjs.PDFWorker();
  const onAbort = (): void => {
    worker.destroy();
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const tasks: ReturnType<typeof pdfjs.getDocument>[] = [];
  function openDocument(bytes: Uint8Array) {
    const dataCopy = new Uint8Array(bytes.byteLength);
    dataCopy.set(bytes);
    const task = pdfjs.getDocument({ data: dataCopy, worker, useSystemFonts: true });
    tasks.push(task);
    return task;
  }

  async function destroy(): Promise<void> {
    signal?.removeEventListener('abort', onAbort);
    for (const task of tasks) {
      await task.destroy().catch(() => undefined);
    }
    tasks.length = 0;
    worker.destroy();
  }

  return { openDocument, destroy };
}

/**
 * Renders thumbnails lazily and sequentially (concurrency = 1, <= 0.5 MP each)
 * using an ephemeral pdfjs-dist PDFWorker that terminates immediately on completion or cancel.
 */
export async function renderPdfThumbnailsSequential(
  pdfBytes: Uint8Array,
  pageIndices: readonly number[],
  onThumbnail: (pageIndex: number, blob: Blob) => void,
  options: { readonly shouldCancel?: () => boolean; readonly signal?: AbortSignal } = {},
): Promise<void> {
  const pdfSession = await createEphemeralPdfSession(options.signal);
  try {
    const pdf = await pdfSession.openDocument(pdfBytes).promise;
    for (const pageIndex of pageIndices) {
      if (options.shouldCancel?.() || options.signal?.aborted) break;
      const page = await pdf.getPage(pageIndex + 1);
      const baseVp = page.getViewport({ scale: 1 });
      const scale = computeThumbnailScale(baseVp.width, baseVp.height);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      try {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await page.render({ canvas, canvasContext: ctx, viewport }).promise;
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.78),
          );
          if (blob && !options.shouldCancel?.() && !options.signal?.aborted) {
            onThumbnail(pageIndex, blob);
          }
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }
  } finally {
    await pdfSession.destroy();
  }
}

/**
 * Renders a single PDF page onto a preview image Blob for interactive redaction.
 * Terminates its ephemeral PDFWorker immediately after rendering or abort.
 */
export async function renderPdfPagePreview(
  asset: PdfSourceAsset,
  pageItem: PdfPageItem,
  signal?: AbortSignal,
): Promise<Blob | null> {
  if (asset.kind !== 'pdf') {
    const rawBlob = new Blob([toExactArrayBuffer(asset.bytes)], {
      type: asset.kind === 'png' ? 'image/png' : 'image/jpeg',
    });
    if (pageItem.rotation === 0) {
      return rawBlob;
    }

    const url = URL.createObjectURL(rawBlob);
    try {
      const img = await loadHtmlImage(url);
      if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;

      const rotated90 = pageItem.rotation === 90 || pageItem.rotation === 270;
      const rawW = rotated90 ? img.naturalHeight : img.naturalWidth;
      const rawH = rotated90 ? img.naturalWidth : img.naturalHeight;
      const scale = Math.min(1, Math.sqrt(16_000_000 / Math.max(1, rawW * rawH)));
      const w = Math.max(1, Math.round(rawW * scale));
      const h = Math.max(1, Math.round(rawH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.rotate((pageItem.rotation * Math.PI) / 180);
        const drawW = Math.round(img.naturalWidth * scale);
        const drawH = Math.round(img.naturalHeight * scale);
        ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();

        return await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/png'),
        );
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const pdfSession = await createEphemeralPdfSession(signal);
  try {
    const pdf = await pdfSession.openDocument(asset.bytes).promise;
    const page = await pdf.getPage(pageItem.sourcePageIndex + 1);
    const totalRotation = (page.rotate + pageItem.rotation) % 360;
    const baseVp = page.getViewport({ scale: 1, rotation: totalRotation });
    const desiredScale = Math.min(2.0, Math.max(1.0, 960 / Math.max(1, baseVp.width)));
    const maxAreaScale = Math.sqrt(16_000_000 / Math.max(1, baseVp.width * baseVp.height));
    const scale = Math.max(0.1, Math.min(desiredScale, maxAreaScale));
    const viewport = page.getViewport({ scale, rotation: totalRotation });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      return await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png'),
      );
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }
  } finally {
    await pdfSession.destroy();
  }
}

export async function renderImageThumbnail(file: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(url);
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;
    const scale = computeThumbnailScale(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.8),
      );
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

function paintRedactionsOnContext(
  ctx: CanvasRenderingContext2D,
  redactions: readonly RedactionBox[],
  width: number,
  height: number,
): void {
  ctx.fillStyle = '#000000';
  for (const box of redactions) {
    ctx.fillRect(
      Math.floor(box.x * width),
      Math.floor(box.y * height),
      Math.ceil(box.width * width),
      Math.ceil(box.height * height),
    );
  }
}

async function rasterizeImageAsset(
  asset: PdfSourceAsset,
  pageItem: PdfPageItem,
  isMobile: boolean,
): Promise<RasterizedPageImage> {
  const blob = new Blob([toExactArrayBuffer(asset.bytes)], {
    type: asset.kind === 'png' ? 'image/png' : 'image/jpeg',
  });
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadHtmlImage(url);
    if (!img) {
      throw new Error('Failed to decode image page.');
    }

    const rotated90 = pageItem.rotation === 90 || pageItem.rotation === 270;
    const rawW = rotated90 ? img.naturalHeight : img.naturalWidth;
    const rawH = rotated90 ? img.naturalWidth : img.naturalHeight;
    const scale = isMobile ? Math.min(1, Math.sqrt(16_000_000 / Math.max(1, rawW * rawH))) : 1;
    const w = Math.max(1, Math.round(rawW * scale));
    const h = Math.max(1, Math.round(rawH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D unavailable.');
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate((pageItem.rotation * Math.PI) / 180);
      const drawW = Math.round(img.naturalWidth * scale);
      const drawH = Math.round(img.naturalHeight * scale);
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();

      paintRedactionsOnContext(ctx, pageItem.redactions, w, h);

      const pngBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Raster encode failed.'))),
          'image/png',
        );
      });
      return {
        bytes: new Uint8Array(await pngBlob.arrayBuffer()),
        mime: 'image/png',
        widthPt: rawW,
        heightPt: rawH,
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function createBrowserPdfRasterizer(signal?: AbortSignal): Promise<{
  readonly rasterize: PageRasterizer;
  readonly cleanup: () => Promise<void>;
}> {
  const pdfSession = await createEphemeralPdfSession(signal);
  type OpenedPdf = Awaited<ReturnType<typeof pdfSession.openDocument>['promise']>;
  const openedDocs = new Map<string, OpenedPdf>();

  const rasterize: PageRasterizer = async (asset, pageItem, opts) => {
    if (asset.kind !== 'pdf') {
      return rasterizeImageAsset(asset, pageItem, opts.isMobile);
    }

    let doc = openedDocs.get(asset.id);
    if (!doc) {
      doc = await pdfSession.openDocument(asset.bytes).promise;
      openedDocs.set(asset.id, doc);
    }

    const page = await doc.getPage(pageItem.sourcePageIndex + 1);
    const totalRotation = (page.rotate + pageItem.rotation) % 360;
    const baseVp = page.getViewport({ scale: 1, rotation: totalRotation });
    const scale = computeRasterScale(baseVp.width, baseVp.height, opts.isMobile, opts.dpi);
    const viewport = page.getViewport({ scale, rotation: totalRotation });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D unavailable for PDF rasterization.');
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      paintRedactionsOnContext(ctx, pageItem.redactions, canvas.width, canvas.height);

      const pngBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode flattened page.'))),
          'image/png',
        );
      });
      return {
        bytes: new Uint8Array(await pngBlob.arrayBuffer()),
        mime: 'image/png',
        widthPt: baseVp.width,
        heightPt: baseVp.height,
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }
  };

  async function cleanup(): Promise<void> {
    openedDocs.clear();
    await pdfSession.destroy();
  }

  return { rasterize, cleanup };
}

/**
 * Assembles an ordered list of PDF and image pages into a single output PDF via @cantoo/pdf-lib.
 * Pages with redactions (or all pages when `flattenAllPages` is enabled) are rasterized sequentially
 * into image-backed PDF pages so underlying selectable text and vector objects are permanently destroyed.
 */
export async function buildOrganizedPdf(
  sources: ReadonlyMap<string, PdfSourceAsset>,
  pages: readonly PdfPageItem[],
  options: ExportPdfOptions = {},
): Promise<Uint8Array> {
  const { degrees, PDFDocument, PDFName } = await import('@cantoo/pdf-lib');
  const outDoc = await PDFDocument.create();
  const loadedDocs = new Map<string, Awaited<ReturnType<typeof PDFDocument.load>>>();

  const needsRaster = pages.some(
    (p) => options.flattenAllPages === true || p.redactions.length > 0,
  );
  const browserRasterizer =
    needsRaster && !options.rasterizePage ? await createBrowserPdfRasterizer(options.signal) : null;
  const rasterizeFn = options.rasterizePage ?? browserRasterizer?.rasterize ?? null;

  const total = Math.max(1, pages.length);
  const dpi = options.rasterDpi ?? 150;
  const isMobile = options.isMobile ?? false;

  try {
    for (let i = 0; i < pages.length; i++) {
      if (options.shouldCancel?.()) {
        throw new Error('PDF export cancelled.');
      }
      const pageItem = pages[i];
      if (!pageItem) continue;
      const asset = sources.get(pageItem.sourceId);
      if (!asset) continue;

      const mustFlatten = options.flattenAllPages === true || pageItem.redactions.length > 0;

      if (mustFlatten && rasterizeFn) {
        const raster = await rasterizeFn(asset, pageItem, { isMobile, dpi });
        const embedded =
          raster.mime === 'image/png'
            ? await outDoc.embedPng(raster.bytes)
            : await outDoc.embedJpg(raster.bytes);
        const page = outDoc.addPage([raster.widthPt, raster.heightPt]);
        page.drawImage(embedded, {
          x: 0,
          y: 0,
          width: raster.widthPt,
          height: raster.heightPt,
        });
      } else if (asset.kind === 'pdf') {
        let srcDoc = loadedDocs.get(asset.id);
        if (!srcDoc) {
          srcDoc = await PDFDocument.load(asset.bytes, { ignoreEncryption: true });
          loadedDocs.set(asset.id, srcDoc);
        }
        const [copied] = await outDoc.copyPages(srcDoc, [pageItem.sourcePageIndex]);
        if (copied) {
          const existingAngle = copied.getRotation().angle;
          const nextAngle = (existingAngle + pageItem.rotation) % 360;
          copied.setRotation(degrees(nextAngle));
          outDoc.addPage(copied);
        }
      } else {
        const embedded =
          asset.kind === 'png'
            ? await outDoc.embedPng(asset.bytes)
            : await outDoc.embedJpg(asset.bytes);
        const dims = embedded.scale(1);
        const page = outDoc.addPage([dims.width, dims.height]);
        page.drawImage(embedded, { x: 0, y: 0, width: dims.width, height: dims.height });
        if (pageItem.rotation !== 0) {
          page.setRotation(degrees(pageItem.rotation));
        }
      }

      options.onProgress?.(Math.round(((i + 1) / total) * 100));
    }

    if (options.stripMetadata !== false) {
      const { stripPdfMetadata } = await import('@suite/engine-pdf');
      stripPdfMetadata(outDoc, PDFName);
    }

    return await outDoc.save({ updateFieldAppearances: false });
  } finally {
    if (browserRasterizer) {
      await browserRasterizer.cleanup();
    }
  }
}

/**
 * Splits selected pages (or each page individually) into separate PDFs bundled into a ZIP via client-zip.
 */
export async function buildSplitPdfZip(
  sources: ReadonlyMap<string, PdfSourceAsset>,
  pages: readonly PdfPageItem[],
  options: ExportPdfOptions = {},
): Promise<{ readonly blob: Blob; readonly filenames: readonly string[] }> {
  const { downloadZip } = await import('client-zip');
  const entries: { readonly name: string; readonly input: Uint8Array }[] = [];
  const filenames: string[] = [];

  for (let i = 0; i < pages.length; i++) {
    if (options.shouldCancel?.()) {
      throw new Error('PDF split cancelled.');
    }
    const pageItem = pages[i];
    if (!pageItem) continue;
    const singleBytes = await buildOrganizedPdf(sources, [pageItem], {
      ...options,
      onProgress: undefined,
    });
    const name = `page-${String(i + 1).padStart(3, '0')}.pdf`;
    filenames.push(name);
    entries.push({ name, input: singleBytes });
    options.onProgress?.(Math.round(((i + 1) / Math.max(1, pages.length)) * 100));
  }

  const blob = await downloadZip(entries).blob();
  return { blob, filenames };
}
