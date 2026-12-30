import { clampNumber, releaseCanvas, type QuarterTurnDegrees } from '@tools/core';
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
const PNG_META_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt']);

export const BACKGROUND_HEX: Readonly<Record<Exclude<StitchBackground, 'transparent'>, string>> = {
  white: '#ffffff',
  light: '#f4f4f5',
  dark: '#18181b',
};

const MODE_FILENAME_PREFIX: Readonly<Record<StitchLayoutMode, string>> = {
  vertical: 'stitched-vertical',
  horizontal: 'stitched-side-by-side',
  grid: 'photo-grid',
  'id-sheet': 'id-card-sheet',
};

export interface StitchRenderOptions extends StitchLayoutOptions {
  readonly background: StitchBackground;
  readonly exportFormat?: StitchExportFormat;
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

export const resolveEffectiveBackground = (
  background: StitchBackground,
  format: StitchExportFormat,
  mode: StitchLayoutMode,
): StitchBackground =>
  mode === 'id-sheet' || (background === 'transparent' && format !== 'png') ? 'white' : background;

export const buildStitchFilename = (mode: StitchLayoutMode, format: StitchExportFormat): string =>
  `${MODE_FILENAME_PREFIX[mode]}.${format === 'jpeg' ? 'jpg' : format}`;

export function computePdfPageDimensionsPt(
  canvasWidth: number,
  canvasHeight: number,
  pageSize: PdfPageSize,
): { readonly width: number; readonly height: number } {
  if (pageSize !== 'match-canvas') return PAPER_DIMENSIONS_PT[pageSize];
  let widthPt = (Math.max(1, canvasWidth) * 72) / 96;
  let heightPt = (Math.max(1, canvasHeight) * 72) / 96;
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

export function hasExifOrTextMetadataMarkers(bytes: Uint8Array): boolean {
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 3 < bytes.length && bytes[offset] === 0xff) {
      const marker = bytes[offset + 1] ?? 0;
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
      if (segLen < 2) break;
      if (marker === 0xe1 || marker === 0xfe) return true;
      offset += 2 + segLen;
    }
    return false;
  }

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
      const chunk = String.fromCharCode(
        bytes[offset + 4] ?? 0,
        bytes[offset + 5] ?? 0,
        bytes[offset + 6] ?? 0,
        bytes[offset + 7] ?? 0,
      );
      if (PNG_META_CHUNKS.has(chunk)) return true;
      if (chunk === 'IEND') break;
      offset += 12 + Math.max(0, length);
    }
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
  const isQuarter = placement.rotation === 90 || placement.rotation === 270;
  const drawW = descriptor.naturalWidth * (isQuarter ? scaleY : scaleX);
  const drawH = descriptor.naturalHeight * (isQuarter ? scaleX : scaleY);

  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  ctx.translate(
    dx - sx * scaleX + (rotDims.width * scaleX) / 2,
    dy - sy * scaleY + (rotDims.height * scaleY) / 2,
  );
  ctx.rotate((placement.rotation * Math.PI) / 180);
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

export function renderStitchedCanvas(
  canvas: HTMLCanvasElement,
  items: readonly StitchImageDescriptor[],
  imagesById: ReadonlyMap<string, CanvasImageSource>,
  options: StitchRenderOptions,
): StitchLayoutPlan {
  const plan = computeStitchLayout(items, options);
  if (plan.width <= 0 || plan.height <= 0 || plan.placements.length === 0) {
    releaseCanvas(canvas);
    return plan;
  }

  const longest = Math.max(plan.width, plan.height);
  const previewScale =
    options.maxPreviewEdgePx && options.maxPreviewEdgePx > 0 && longest > options.maxPreviewEdgePx
      ? options.maxPreviewEdgePx / longest
      : 1;

  const renderW = Math.max(1, Math.round(plan.width * previewScale));
  const renderH = Math.max(1, Math.round(plan.height * previewScale));
  canvas.width = renderW;
  canvas.height = renderH;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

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
    if (source && descriptor) drawPlacedImage(ctx, source, descriptor, placement, previewScale);
  }
  return plan;
}

export async function extractNormalizedStripForOverlap(
  source: CanvasImageSource,
  naturalWidth: number,
  naturalHeight: number,
  rotation: QuarterTurnDegrees,
  sampleWidth = 128,
): Promise<OverlapStripInput> {
  const rot = getRotatedDimensions(naturalWidth, naturalHeight, rotation);
  const targetW = Math.max(16, Math.min(sampleWidth, rot.width));
  const targetH = Math.max(16, Math.round(rot.height * (targetW / Math.max(1, rot.width))));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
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
    return { rgba: ctx.getImageData(0, 0, targetW, targetH).data, width: targetW, height: targetH };
  } finally {
    releaseCanvas(canvas);
  }
}

export async function exportStitchedImage(
  items: readonly StitchImageDescriptor[],
  imagesById: ReadonlyMap<string, CanvasImageSource>,
  options: StitchRenderOptions,
  format: 'png' | 'jpeg',
  qualityPercent = 92,
): Promise<ExportedStitchImage> {
  const { encodeCanvasToCleanImage } = await import('@tools/engine-image');
  const canvas = document.createElement('canvas');
  try {
    const plan = renderStitchedCanvas(canvas, items, imagesById, {
      ...options,
      exportFormat: format,
      maxPreviewEdgePx: undefined,
    });
    if (plan.width <= 0 || plan.height <= 0) throw new Error('No images available to export.');
    const encoded = await encodeCanvasToCleanImage(canvas, {
      format,
      quality: clampNumber(qualityPercent, 40, 100),
    });
    return {
      blob: encoded.blob,
      bytes: encoded.bytes,
      width: plan.width,
      height: plan.height,
      mime: format === 'jpeg' ? 'image/jpeg' : 'image/png',
      wasClamped: plan.wasClamped,
    };
  } finally {
    releaseCanvas(canvas);
  }
}

export async function exportStitchedPdf(
  options: ExportStitchedPdfOptions,
): Promise<ExportedStitchPdf> {
  const { buildPdfFromImages } = await import('@tools/engine-pdf');
  const pageDims = computePdfPageDimensionsPt(
    options.canvasWidth,
    options.canvasHeight,
    options.pageSize,
  );
  const imgW = Math.max(1, options.canvasWidth);
  const imgH = Math.max(1, options.canvasHeight);
  const fillPage =
    options.pageSize === 'match-canvas' ||
    (options.layoutMode === 'id-sheet' &&
      Math.abs(imgW / imgH - pageDims.width / pageDims.height) < 0.02);

  const bytes = await buildPdfFromImages([
    {
      bytes: options.imageBytes,
      mime: options.mime,
      pageWidthPt: pageDims.width,
      pageHeightPt: pageDims.height,
      fillPage,
      marginPt: options.layoutMode === 'id-sheet' ? 0 : 28,
      imageWidth: imgW,
      imageHeight: imgH,
    },
  ]);
  return { bytes, pageWidthPt: pageDims.width, pageHeightPt: pageDims.height };
}
