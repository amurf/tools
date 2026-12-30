import { downloadZip } from 'client-zip';
import {
  canvasToBlob,
  clampNumber,
  loadHtmlImage,
  moveArrayItem,
  releaseCanvas,
  rotateClockwise90,
  rotateNormalizedBox90,
  stripPngMetadata,
  toExactArrayBuffer,
  type QuarterTurnDegrees,
} from '@tools/core';

export type PdfSourceAsset = {
  readonly id: string;
  readonly name: string;
  readonly kind: 'pdf' | 'jpeg' | 'png';
  readonly bytes: Uint8Array;
};
export type RedactionBox = {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};
export type PdfPageItem = {
  readonly id: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly sourceKind: 'pdf' | 'jpeg' | 'png';
  readonly sourcePageIndex: number;
  readonly rotation: 0 | 90 | 180 | 270;
  readonly selected: boolean;
  readonly redactions: readonly RedactionBox[];
};
export type RasterizedPageImage = {
  readonly bytes: Uint8Array;
  readonly mime: 'image/png' | 'image/jpeg';
  readonly widthPt: number;
  readonly heightPt: number;
};
export type PageRasterizer = (
  asset: PdfSourceAsset,
  pageItem: PdfPageItem,
  options: { readonly isMobile: boolean; readonly dpi: number },
) => Promise<RasterizedPageImage>;
export type ExportPdfOptions = {
  readonly stripMetadata?: boolean;
  readonly flattenAllPages?: boolean;
  readonly isMobile?: boolean;
  readonly rasterDpi?: number;
  readonly rasterizePage?: PageRasterizer;
  readonly onProgress?: (progress: number) => void;
  readonly shouldCancel?: () => boolean;
  readonly signal?: AbortSignal;
};

export const rotatePageDegrees = (cur: QuarterTurnDegrees): QuarterTurnDegrees =>
  rotateClockwise90(cur);
export const rotateRedactionBoxClockwise = (box: RedactionBox): RedactionBox => ({
  id: box.id,
  ...rotateNormalizedBox90(box),
});
export const movePageItem = moveArrayItem;
export const computeThumbnailScale = (w: number, h: number): number =>
  clampNumber(Math.sqrt(500_000 / Math.max(1, w * h)), 0.15, 1.0);

export async function getPdfPageCount(pdfBytes: Uint8Array): Promise<number> {
  const { loadUnencryptedPdfDocument } = await import('@tools/engine-pdf');
  return (await loadUnencryptedPdfDocument(pdfBytes)).getPageCount();
}

export async function renderPdfThumbnailsSequential(
  pdfBytes: Uint8Array,
  pageIndices: readonly number[],
  onThumbnail: (pageIndex: number, blob: Blob) => void,
  opts: { readonly shouldCancel?: () => boolean; readonly signal?: AbortSignal } = {},
): Promise<void> {
  const { renderPdfThumbnailsSequential: render } = await import('@tools/engine-pdf');
  await render(pdfBytes, pageIndices, onThumbnail, opts);
}

function paintRedactions(
  ctx: CanvasRenderingContext2D,
  boxes: readonly RedactionBox[],
  w: number,
  h: number,
): void {
  if (boxes.length === 0) return;
  ctx.fillStyle = '#000000';
  for (const b of boxes)
    ctx.fillRect(
      Math.floor(b.x * w),
      Math.floor(b.y * h),
      Math.ceil(b.width * w),
      Math.ceil(b.height * h),
    );
}

async function renderImageToPng(
  asset: PdfSourceAsset,
  rotation: QuarterTurnDegrees,
  clamp16Mp: boolean,
  redactions?: readonly RedactionBox[],
): Promise<{ blob: Blob; rawW: number; rawH: number } | null> {
  const url = URL.createObjectURL(
    new Blob([toExactArrayBuffer(asset.bytes)], {
      type: asset.kind === 'png' ? 'image/png' : 'image/jpeg',
    }),
  );
  try {
    const img = await loadHtmlImage(url);
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;
    const swap = rotation === 90 || rotation === 270;
    const [rawW, rawH] = swap
      ? [img.naturalHeight, img.naturalWidth]
      : [img.naturalWidth, img.naturalHeight];
    const scale = clamp16Mp ? Math.min(1, Math.sqrt(16_000_000 / Math.max(1, rawW * rawH))) : 1;
    const [w, h] = [Math.max(1, Math.round(rawW * scale)), Math.max(1, Math.round(rawH * scale))];
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [w, h];
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      const [dw, dh] = [
        Math.round(img.naturalWidth * scale),
        Math.round(img.naturalHeight * scale),
      ];
      ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
      if (redactions) paintRedactions(ctx, redactions, w, h);
      const blob = await canvasToBlob(canvas, 'image/png');
      return blob ? { blob, rawW, rawH } : null;
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function renderPdfPagePreview(
  asset: PdfSourceAsset,
  pageItem: PdfPageItem,
  signal?: AbortSignal,
): Promise<Blob | null> {
  if (asset.kind !== 'pdf') {
    if (pageItem.rotation === 0)
      return new Blob([toExactArrayBuffer(asset.bytes)], {
        type: asset.kind === 'png' ? 'image/png' : 'image/jpeg',
      });
    return (await renderImageToPng(asset, pageItem.rotation, true))?.blob ?? null;
  }
  const { renderPdfPageToBlob } = await import('@tools/engine-pdf');
  const res = await renderPdfPageToBlob(asset.bytes, pageItem.sourcePageIndex + 1, {
    extraRotation: pageItem.rotation,
    maxWidthPx: 960,
    background: '#ffffff',
    mime: 'image/png',
    signal,
  });
  return res?.blob ?? null;
}

export async function renderImageThumbnail(file: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(url);
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;
    const s = computeThumbnailScale(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [
      Math.max(1, Math.round(img.naturalWidth * s)),
      Math.max(1, Math.round(img.naturalHeight * s)),
    ];
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return await canvasToBlob(canvas, 'image/jpeg', 0.8);
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function createBrowserRasterizer(signal?: AbortSignal) {
  const { createMultiDocPdfRasterizer } = await import('@tools/engine-pdf');
  const multi = await createMultiDocPdfRasterizer(signal);
  const rasterize: PageRasterizer = async (asset, page, opts) => {
    if (asset.kind !== 'pdf') {
      const res = await renderImageToPng(asset, page.rotation, opts.isMobile, page.redactions);
      if (!res) throw new Error('Raster encode failed.');
      return {
        bytes: stripPngMetadata(new Uint8Array(await res.blob.arrayBuffer())),
        mime: 'image/png',
        widthPt: res.rawW,
        heightPt: res.rawH,
      };
    }
    return multi.withRasterizedPage(
      asset.id,
      asset.bytes,
      page.sourcePageIndex + 1,
      {
        extraRotation: page.rotation,
        isMobile: opts.isMobile,
        dpi: opts.dpi,
        background: '#ffffff',
        signal,
      },
      async ({ canvas, ctx, width, height, baseWidthPt, baseHeightPt }) => {
        paintRedactions(ctx, page.redactions, width, height);
        const png = await canvasToBlob(canvas, 'image/png');
        if (!png) throw new Error('Failed to encode flattened page.');
        return {
          bytes: stripPngMetadata(new Uint8Array(await png.arrayBuffer())),
          mime: 'image/png',
          widthPt: baseWidthPt,
          heightPt: baseHeightPt,
        };
      },
    );
  };
  return { rasterize, cleanup: () => multi.cleanup() };
}

export async function buildOrganizedPdf(
  sources: ReadonlyMap<string, PdfSourceAsset>,
  pages: readonly PdfPageItem[],
  opts: ExportPdfOptions = {},
): Promise<Uint8Array> {
  const { loadPdfLib, stripPdfMetadata } = await import('@tools/engine-pdf');
  const { degrees, PDFDocument, PDFName } = await loadPdfLib();
  const outDoc = await PDFDocument.create();
  const loaded = new Map<string, Awaited<ReturnType<typeof PDFDocument.load>>>();
  const needsRaster = pages.some((p) => opts.flattenAllPages === true || p.redactions.length > 0);
  const browser =
    needsRaster && !opts.rasterizePage ? await createBrowserRasterizer(opts.signal) : null;
  const rasterize = opts.rasterizePage ?? browser?.rasterize ?? null;
  const [total, dpi, isMobile] = [
    Math.max(1, pages.length),
    opts.rasterDpi ?? 150,
    opts.isMobile ?? false,
  ];

  try {
    for (const [i, item] of pages.entries()) {
      if (opts.shouldCancel?.()) throw new Error('PDF export cancelled.');
      const asset = sources.get(item.sourceId);
      if (!asset) continue;
      if ((opts.flattenAllPages === true || item.redactions.length > 0) && rasterize) {
        const r = await rasterize(asset, item, { isMobile, dpi });
        const img =
          r.mime === 'image/png' ? await outDoc.embedPng(r.bytes) : await outDoc.embedJpg(r.bytes);
        outDoc
          .addPage([r.widthPt, r.heightPt])
          .drawImage(img, { x: 0, y: 0, width: r.widthPt, height: r.heightPt });
      } else if (asset.kind === 'pdf') {
        let src = loaded.get(asset.id);
        if (!src) {
          src = await PDFDocument.load(asset.bytes, { ignoreEncryption: true });
          loaded.set(asset.id, src);
        }
        const [copied] = await outDoc.copyPages(src, [item.sourcePageIndex]);
        if (copied) {
          copied.setRotation(degrees((copied.getRotation().angle + item.rotation) % 360));
          outDoc.addPage(copied);
        }
      } else {
        const img =
          asset.kind === 'png'
            ? await outDoc.embedPng(asset.bytes)
            : await outDoc.embedJpg(asset.bytes);
        const { width, height } = img.scale(1);
        const p = outDoc.addPage([width, height]);
        p.drawImage(img, { x: 0, y: 0, width, height });
        if (item.rotation !== 0) p.setRotation(degrees(item.rotation));
      }
      opts.onProgress?.(Math.round(((i + 1) / total) * 100));
    }
    if (opts.stripMetadata !== false) stripPdfMetadata(outDoc, PDFName);
    return await outDoc.save({ updateFieldAppearances: false });
  } finally {
    if (browser) await browser.cleanup();
  }
}

export async function buildSplitPdfZip(
  sources: ReadonlyMap<string, PdfSourceAsset>,
  pages: readonly PdfPageItem[],
  opts: ExportPdfOptions = {},
): Promise<{ readonly blob: Blob; readonly filenames: readonly string[] }> {
  const entries: { readonly name: string; readonly input: Uint8Array }[] = [];
  const filenames: string[] = [];
  for (const [i, item] of pages.entries()) {
    if (opts.shouldCancel?.()) throw new Error('PDF split cancelled.');
    const input = await buildOrganizedPdf(sources, [item], { ...opts, onProgress: undefined });
    const name = `page-${String(i + 1).padStart(3, '0')}.pdf`;
    filenames.push(name);
    entries.push({ name, input });
    opts.onProgress?.(Math.round(((i + 1) / Math.max(1, pages.length)) * 100));
  }
  return { blob: await downloadZip(entries).blob(), filenames };
}
