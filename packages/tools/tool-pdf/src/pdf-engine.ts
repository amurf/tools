import type { PDFDocument as PdfLibDocument, PDFName as PdfLibName } from '@cantoo/pdf-lib';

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

export interface ExportPdfOptions {
  readonly stripMetadata?: boolean;
  readonly flattenAllPages?: boolean;
  readonly isMobile?: boolean;
  readonly onProgress?: (progress: number) => void;
  readonly shouldCancel?: () => boolean;
}

const MAX_THUMBNAIL_PIXELS = 500_000; // <= 0.5 MP per SPEC §2.1 & §5.1

export function rotatePageDegrees(current: 0 | 90 | 180 | 270): 0 | 90 | 180 | 270 {
  if (current === 0) return 90;
  if (current === 90) return 180;
  if (current === 180) return 270;
  return 0;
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
  // PDF user space is 72 points per inch -> 150 DPI = 150/72 ≈ 2.083x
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
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  return pdfjs;
}

export async function getPdfPageCount(pdfBytes: Uint8Array): Promise<number> {
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  return doc.getPageCount();
}

/**
 * Renders thumbnails lazily and sequentially (concurrency = 1, <= 0.5 MP each)
 * using an ephemeral pdfjs-dist PDFWorker that terminates immediately on completion or cancel.
 */
export async function renderPdfThumbnailsSequential(
  pdfBytes: Uint8Array,
  pageIndices: readonly number[],
  onThumbnail: (pageIndex: number, blob: Blob) => void,
  options: { readonly shouldCancel?: () => boolean } = {},
): Promise<void> {
  const pdfjs = await loadPdfJs();
  const worker = new pdfjs.PDFWorker();
  const dataCopy = new Uint8Array(pdfBytes.byteLength);
  dataCopy.set(pdfBytes);

  const loadingTask = pdfjs.getDocument({
    data: dataCopy,
    worker,
    useSystemFonts: true,
  });

  try {
    const pdf = await loadingTask.promise;
    for (const pageIndex of pageIndices) {
      if (options.shouldCancel?.()) break;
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
          if (blob && !options.shouldCancel?.()) {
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
    await loadingTask.destroy().catch(() => undefined);
    worker.destroy();
  }
}

export async function renderImageThumbnail(file: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.addEventListener('load', () => resolve(el), { once: true });
      el.addEventListener('error', () => resolve(null), { once: true });
      el.src = url;
    });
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

function stripPdfMetadata(pdfDoc: PdfLibDocument, PDFName: typeof PdfLibName): void {
  pdfDoc.setTitle('');
  pdfDoc.setAuthor('');
  pdfDoc.setSubject('');
  pdfDoc.setKeywords([]);
  pdfDoc.setProducer('');
  pdfDoc.setCreator('');
  // Delete XMP /Metadata stream from catalog & /Info trailer dictionary so zero metadata leaks
  pdfDoc.catalog.delete(PDFName.of('Metadata'));
  const infoRef = pdfDoc.context.trailerInfo.Info;
  if (infoRef) {
    pdfDoc.context.trailerInfo.Info = undefined;
  }
}

/**
 * Assembles an ordered list of PDF and image pages into a single output PDF via @cantoo/pdf-lib,
 * applying rotations and stripping Info + XMP metadata by default.
 */
export async function buildOrganizedPdf(
  sources: ReadonlyMap<string, PdfSourceAsset>,
  pages: readonly PdfPageItem[],
  options: ExportPdfOptions = {},
): Promise<Uint8Array> {
  const { degrees, PDFDocument, PDFName } = await import('@cantoo/pdf-lib');
  const outDoc = await PDFDocument.create();
  const loadedDocs = new Map<string, Awaited<ReturnType<typeof PDFDocument.load>>>();

  const total = Math.max(1, pages.length);

  for (let i = 0; i < pages.length; i++) {
    if (options.shouldCancel?.()) {
      throw new Error('PDF export cancelled.');
    }
    const pageItem = pages[i];
    if (!pageItem) continue;
    const asset = sources.get(pageItem.sourceId);
    if (!asset) continue;

    if (asset.kind === 'pdf') {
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
    stripPdfMetadata(outDoc, PDFName);
  }

  return outDoc.save({ updateFieldAppearances: false });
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
