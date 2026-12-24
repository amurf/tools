import { toExactArrayBuffer, type QuarterTurnDegrees } from '@suite/core';
import type { OverlapStripInput } from './overlap-detector.ts';
import {
  PAPER_DIMENSIONS_PT,
  computeStitchLayout,
  getRotatedDimensions,
  type PdfPageSize,
  type StitchBackground,
  type StitchExportFormat,
  type StitchImageDescriptor,
  type StitchLayoutMode,
  type StitchLayoutOptions,
  type StitchLayoutPlan,
  type StitchPlacement,
} from './stitch-layout.ts';

const MAX_PDF_PAGE_PT = 14_400;

export const BACKGROUND_HEX: Readonly<Record<Exclude<StitchBackground, 'transparent'>, string>> = {
  white: '#ffffff',
  light: '#f4f4f5',
  dark: '#18181b',
};

export interface StitchRenderOptions extends StitchLayoutOptions {
  readonly background: StitchBackground;
  readonly exportFormat?: StitchExportFormat;
  /** Optional preview cap so interactive canvas rendering stays fast without losing export resolution. */
  readonly maxPreviewEdgePx?: number;
}

export interface ExportedStitchImage {
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly mime: 'image/png' | 'image/jpeg';
  readonly wasClamped: boolean;
}

export interface ExportStitchedPdfOptions {
  readonly imageBytes: Uint8Array;
  readonly mime: 'image/png' | 'image/jpeg';
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly pageSize: PdfPageSize;
  readonly layoutMode: StitchLayoutMode;
}

export interface ExportedStitchPdf {
  readonly bytes: Uint8Array;
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
}

export function resolveEffectiveBackground(
  background: StitchBackground,
  format: StitchExportFormat,
  mode: StitchLayoutMode,
): StitchBackground {
  if (mode === 'id-sheet') {
    return 'white';
  }
  if (background === 'transparent' && format !== 'png') {
    return 'white';
  }
  return background;
}

const MODE_FILENAME_PREFIX: Readonly<Record<StitchLayoutMode, string>> = {
  vertical: 'stitched-vertical',
  horizontal: 'stitched-side-by-side',
  grid: 'photo-grid',
  'id-sheet': 'id-card-sheet',
};

export function buildStitchFilename(mode: StitchLayoutMode, format: StitchExportFormat): string {
  const ext = format === 'jpeg' ? 'jpg' : format;
  return `${MODE_FILENAME_PREFIX[mode]}.${ext}`;
}

export function computePdfPageDimensionsPt(
  canvasWidth: number,
  canvasHeight: number,
  pageSize: PdfPageSize,
): { readonly width: number; readonly height: number } {
  if (pageSize === 'a4') {
    return PAPER_DIMENSIONS_PT.a4;
  }
  if (pageSize === 'letter') {
    return PAPER_DIMENSIONS_PT.letter;
  }
  const safeW = Math.max(1, canvasWidth);
  const safeH = Math.max(1, canvasHeight);
  // 96 CSS px = 72 PDF pt
  let widthPt = (safeW * 72) / 96;
  let heightPt = (safeH * 72) / 96;
  const maxDim = Math.max(widthPt, heightPt);
  if (maxDim > MAX_PDF_PAGE_PT) {
    const scale = MAX_PDF_PAGE_PT / maxDim;
    widthPt *= scale;
    heightPt *= scale;
  }
  return {
    width: Math.max(1, Number(widthPt.toFixed(2))),
    height: Math.max(1, Number(heightPt.toFixed(2))),
  };
}

/**
 * Inspects JPEG (APP1 EXIF / COM) or PNG (eXIf / tEXt / iTXt / zTXt) container chunks
 * to verify exported images carry zero EXIF/GPS or embedded text metadata.
 */
export function hasExifOrTextMetadataMarkers(bytes: Uint8Array): boolean {
  // JPEG SOI (FF D8)
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 3 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1] ?? 0;
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      const segLen = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
      if (segLen < 2) break;
      if (marker === 0xe1 || marker === 0xfe) {
        return true;
      }
      offset += 2 + segLen;
    }
    return false;
  }

  // PNG signature (89 50 4E 47 0D 0A 1A 0A)
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    let offset = 8;
    while (offset + 8 <= bytes.length) {
      const length =
        ((bytes[offset] ?? 0) << 24) |
        ((bytes[offset + 1] ?? 0) << 16) |
        ((bytes[offset + 2] ?? 0) << 8) |
        (bytes[offset + 3] ?? 0);
      const chunkType = String.fromCharCode(
        bytes[offset + 4] ?? 0,
        bytes[offset + 5] ?? 0,
        bytes[offset + 6] ?? 0,
        bytes[offset + 7] ?? 0,
      );
      if (
        chunkType === 'eXIf' ||
        chunkType === 'tEXt' ||
        chunkType === 'iTXt' ||
        chunkType === 'zTXt'
      ) {
        return true;
      }
      if (chunkType === 'IEND') break;
      offset += 12 + Math.max(0, length);
    }
    return false;
  }

  return false;
}

function drawPlacedImage(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  descriptor: StitchImageDescriptor,
  placement: StitchPlacement,
  previewScale: number,
): void {
  const dx = placement.dx * previewScale;
  const dy = placement.dy * previewScale;
  const dw = placement.dw * previewScale;
  const dh = placement.dh * previewScale;
  const { sx, sy, sw, sh } = placement.sourceCrop;

  if (placement.rotation === 0) {
    ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
    return;
  }

  const rotDims = getRotatedDimensions(
    descriptor.naturalWidth,
    descriptor.naturalHeight,
    placement.rotation,
  );
  const scaleX = dw / Math.max(1, sw);
  const scaleY = dh / Math.max(1, sh);
  const originX = dx - sx * scaleX;
  const originY = dy - sy * scaleY;
  const fullRotW = rotDims.width * scaleX;
  const fullRotH = rotDims.height * scaleY;
  const centerX = originX + fullRotW / 2;
  const centerY = originY + fullRotH / 2;

  const isQuarterTurn = placement.rotation === 90 || placement.rotation === 270;
  const drawW = isQuarterTurn ? descriptor.naturalWidth * scaleY : descriptor.naturalWidth * scaleX;
  const drawH = isQuarterTurn
    ? descriptor.naturalHeight * scaleX
    : descriptor.naturalHeight * scaleY;

  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  ctx.translate(centerX, centerY);
  ctx.rotate((placement.rotation * Math.PI) / 180);
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

/**
 * Renders the stitched composition onto a Canvas element using deterministic layout math.
 * Zero extra intermediate canvases are allocated even when items are rotated.
 */
export function renderStitchedCanvas(
  canvas: HTMLCanvasElement,
  items: readonly StitchImageDescriptor[],
  imagesById: ReadonlyMap<string, CanvasImageSource>,
  options: StitchRenderOptions,
): StitchLayoutPlan {
  const plan = computeStitchLayout(items, options);
  if (plan.width <= 0 || plan.height <= 0 || plan.placements.length === 0) {
    canvas.width = 0;
    canvas.height = 0;
    return plan;
  }

  let previewScale = 1;
  if (options.maxPreviewEdgePx && options.maxPreviewEdgePx > 0) {
    const longest = Math.max(plan.width, plan.height);
    if (longest > options.maxPreviewEdgePx) {
      previewScale = options.maxPreviewEdgePx / longest;
    }
  }

  const renderW = Math.max(1, Math.round(plan.width * previewScale));
  const renderH = Math.max(1, Math.round(plan.height * previewScale));
  canvas.width = renderW;
  canvas.height = renderH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  ctx.clearRect(0, 0, renderW, renderH);
  const bg = resolveEffectiveBackground(
    options.background,
    options.exportFormat ?? 'png',
    options.mode,
  );
  if (bg !== 'transparent') {
    ctx.fillStyle = BACKGROUND_HEX[bg];
    ctx.fillRect(0, 0, renderW, renderH);
  }

  const itemsById = new Map(items.map((item) => [item.id, item]));
  for (const placement of plan.placements) {
    const source = imagesById.get(placement.itemId);
    const descriptor = itemsById.get(placement.itemId);
    if (!source || !descriptor) continue;
    drawPlacedImage(ctx, source, descriptor, placement, previewScale);
  }

  return plan;
}

/**
 * Samples a rotated image into a small normalized RGBA strip for scroll-overlap detection
 * and immediately zeroes the temporary canvas via `@suite/engine-image`.
 */
export async function extractNormalizedStripForOverlap(
  source: CanvasImageSource,
  naturalWidth: number,
  naturalHeight: number,
  rotation: QuarterTurnDegrees,
  sampleWidth = 128,
): Promise<OverlapStripInput> {
  const { releaseCanvas } = await import('@suite/engine-image');
  const rot = getRotatedDimensions(naturalWidth, naturalHeight, rotation);
  const targetW = Math.max(16, Math.min(sampleWidth, rot.width));
  const scale = targetW / Math.max(1, rot.width);
  const targetH = Math.max(16, Math.round(rot.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.save();
    ctx.translate(targetW / 2, targetH / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    const isQuarter = rotation === 90 || rotation === 270;
    const dw = isQuarter ? targetH : targetW;
    const dh = isQuarter ? targetW : targetH;
    ctx.drawImage(source, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
    const data = ctx.getImageData(0, 0, targetW, targetH).data;
    return { rgba: data, width: targetW, height: targetH };
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * Composites and exports an EXIF-stripped PNG or JPEG on a temporary offscreen Canvas
 * and immediately releases the canvas backing store in `finally`.
 */
export async function exportStitchedImage(
  items: readonly StitchImageDescriptor[],
  imagesById: ReadonlyMap<string, CanvasImageSource>,
  options: StitchRenderOptions,
  format: 'png' | 'jpeg',
  qualityPercent = 92,
): Promise<ExportedStitchImage> {
  const { releaseCanvas, stripJpegMetadata, stripPngMetadata } =
    await import('@suite/engine-image');
  const canvas = document.createElement('canvas');
  try {
    const plan = renderStitchedCanvas(canvas, items, imagesById, {
      ...options,
      exportFormat: format,
      maxPreviewEdgePx: undefined,
    });
    if (plan.width <= 0 || plan.height <= 0) {
      throw new Error('No images available to export.');
    }

    const mime: 'image/png' | 'image/jpeg' = format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const clampedQuality = Math.max(0.4, Math.min(1, qualityPercent / 100));
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Could not encode stitched canvas image.'));
        },
        mime,
        format === 'jpeg' ? clampedQuality : undefined,
      );
    });
    const rawBytes = new Uint8Array(await blob.arrayBuffer());
    const bytes = format === 'jpeg' ? stripJpegMetadata(rawBytes) : stripPngMetadata(rawBytes);
    const cleanBlob =
      bytes === rawBytes ? blob : new Blob([toExactArrayBuffer(bytes)], { type: mime });
    return {
      blob: cleanBlob,
      bytes,
      width: plan.width,
      height: plan.height,
      mime,
      wasClamped: plan.wasClamped,
    };
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * Wraps the EXIF-stripped stitched image inside a clean single-page PDF (A4, US Letter,
 * or Match Canvas) via lazy `@suite/engine-pdf` with Info + XMP metadata stripped.
 */
export async function exportStitchedPdf(
  options: ExportStitchedPdfOptions,
): Promise<ExportedStitchPdf> {
  const { loadPdfLib, stripPdfMetadata } = await import('@suite/engine-pdf');
  const { PDFDocument, PDFName } = await loadPdfLib();

  const pdfDoc = await PDFDocument.create();
  const pageDims = computePdfPageDimensionsPt(
    options.canvasWidth,
    options.canvasHeight,
    options.pageSize,
  );
  const page = pdfDoc.addPage([pageDims.width, pageDims.height]);

  const embedded =
    options.mime === 'image/png'
      ? await pdfDoc.embedPng(options.imageBytes)
      : await pdfDoc.embedJpg(options.imageBytes);

  const imgW = Math.max(1, options.canvasWidth);
  const imgH = Math.max(1, options.canvasHeight);

  const isDirectSheetMatch =
    options.pageSize === 'match-canvas' ||
    (options.layoutMode === 'id-sheet' &&
      Math.abs(imgW / imgH - pageDims.width / pageDims.height) < 0.02);

  if (isDirectSheetMatch) {
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: pageDims.width,
      height: pageDims.height,
    });
  } else {
    const marginPt = options.layoutMode === 'id-sheet' ? 0 : 28;
    const availW = Math.max(1, pageDims.width - marginPt * 2);
    const availH = Math.max(1, pageDims.height - marginPt * 2);
    const scale = Math.min(availW / imgW, availH / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const x = (pageDims.width - drawW) / 2;
    const y = (pageDims.height - drawH) / 2;
    page.drawImage(embedded, { x, y, width: drawW, height: drawH });
  }

  stripPdfMetadata(pdfDoc, PDFName);
  const bytes = await pdfDoc.save({
    addDefaultPage: false,
    updateFieldAppearances: false,
  });

  return {
    bytes,
    pageWidthPt: pageDims.width,
    pageHeightPt: pageDims.height,
  };
}
