import {
  IOS_MAX_CANVAS_PIXELS,
  MOBILE_EDIT_MAX_EDGE_PX,
  clampNumber,
  releaseCanvas,
  type NormalizedBox,
  type QuarterTurnDegrees,
} from '@tools/core';

export const DESKTOP_OCR_MAX_PIXELS = 40_000_000;
export const DESKTOP_OCR_MAX_EDGE_PX = 8192;
const MIN_CROP_SPAN = 0.02;

export interface PreprocessOptions {
  readonly grayscaleContrast: boolean;
}

export interface WorkingDimensions {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly wasClamped: boolean;
}

export interface PreparedOcrBitmap {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface RenderToOcrRgbaOptions {
  readonly rotation: QuarterTurnDegrees;
  readonly cropRect: NormalizedBox | null;
  readonly grayscaleContrast: boolean;
  readonly isMobile: boolean;
}

const clamp01 = (v: number): number => (Number.isFinite(v) ? clampNumber(v, 0, 1) : 0);
const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;

export function normalizeCropBox(box: NormalizedBox | null): NormalizedBox | null {
  if (!box) return null;
  const x0 = clamp01(box.x);
  const y0 = clamp01(box.y);
  const width = round4(clamp01(box.x + box.width) - x0);
  const height = round4(clamp01(box.y + box.height) - y0);
  return width < MIN_CROP_SPAN || height < MIN_CROP_SPAN
    ? null
    : { x: round4(x0), y: round4(y0), width, height };
}

export function computeOcrWorkingDimensions(
  naturalWidth: number,
  naturalHeight: number,
  isMobile: boolean,
): WorkingDimensions {
  const safeW = Math.max(1, Math.round(naturalWidth));
  const safeH = Math.max(1, Math.round(naturalHeight));
  const maxEdge = isMobile ? MOBILE_EDIT_MAX_EDGE_PX : DESKTOP_OCR_MAX_EDGE_PX;
  const maxPixels = isMobile ? IOS_MAX_CANVAS_PIXELS : DESKTOP_OCR_MAX_PIXELS;
  const edgeScale = Math.min(1, maxEdge / Math.max(safeW, safeH));
  const pixels = safeW * safeH;
  const scale =
    pixels * edgeScale * edgeScale > maxPixels
      ? Math.min(edgeScale, Math.sqrt(maxPixels / pixels))
      : edgeScale;

  if (scale >= 1) return { width: safeW, height: safeH, scale: 1, wasClamped: false };
  return {
    width: Math.max(1, Math.floor(safeW * scale)),
    height: Math.max(1, Math.floor(safeH * scale)),
    scale,
    wasClamped: true,
  };
}

const compositeWhite = (ch: number, a: number): number =>
  a === 255 ? ch : Math.round((ch * a + 255 * (255 - a)) / 255);

export function preprocessRgbaForOcr(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: PreprocessOptions,
): Uint8ClampedArray {
  const pixelCount = Math.min(Math.floor(rgba.byteLength / 4), Math.max(0, width * height));
  const out = new Uint8ClampedArray(pixelCount * 4);

  if (!options.grayscaleContrast) {
    for (let i = 0; i < pixelCount; i++) {
      const o = i * 4;
      const a = rgba[o + 3] ?? 255;
      out[o] = compositeWhite(rgba[o] ?? 255, a);
      out[o + 1] = compositeWhite(rgba[o + 1] ?? 255, a);
      out[o + 2] = compositeWhite(rgba[o + 2] ?? 255, a);
      out[o + 3] = 255;
    }
    return out;
  }

  const luma = new Uint8Array(pixelCount);
  const hist = new Uint32Array(256);
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    const a = rgba[o + 3] ?? 255;
    const r = compositeWhite(rgba[o] ?? 255, a);
    const g = compositeWhite(rgba[o + 1] ?? 255, a);
    const b = compositeWhite(rgba[o + 2] ?? 255, a);
    const y = clampNumber(Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b), 0, 255);
    luma[i] = y;
    hist[y] = (hist[y] ?? 0) + 1;
  }

  const lowTarget = Math.floor(pixelCount * 0.02);
  const highTarget = Math.ceil(pixelCount * 0.98);
  let low = -1;
  let high = 255;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v] ?? 0;
    if (low === -1 && acc > lowTarget) low = v;
    if (acc >= highTarget) {
      high = v;
      break;
    }
  }
  if (low === -1) low = 0;

  const span = high - low;
  for (let i = 0; i < pixelCount; i++) {
    const rawY = luma[i] ?? 255;
    const mapped = span >= 12 ? Math.round(clampNumber((rawY - low) / span, 0, 1) * 255) : rawY;
    const o = i * 4;
    out[o] = mapped;
    out[o + 1] = mapped;
    out[o + 2] = mapped;
    out[o + 3] = 255;
  }
  return out;
}

function acquireWhiteCtx(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  label: string,
): CanvasRenderingContext2D {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error(`Could not acquire 2D canvas context for ${label}.`);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  return ctx;
}

export function renderSourceToOcrRgba(
  source: HTMLImageElement | HTMLCanvasElement,
  options: RenderToOcrRgbaOptions,
): PreparedOcrBitmap {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const quarterTurn = options.rotation === 90 || options.rotation === 270;
  const rotatedCanvas = document.createElement('canvas');
  const cropCanvas = document.createElement('canvas');

  try {
    const working = computeOcrWorkingDimensions(
      quarterTurn ? srcH : srcW,
      quarterTurn ? srcW : srcH,
      options.isMobile,
    );
    const rotCtx = acquireWhiteCtx(
      rotatedCanvas,
      working.width,
      working.height,
      'OCR preprocessing',
    );
    rotCtx.save();
    rotCtx.translate(working.width / 2, working.height / 2);
    rotCtx.rotate((options.rotation * Math.PI) / 180);
    const drawW = quarterTurn ? working.height : working.width;
    const drawH = quarterTurn ? working.width : working.height;
    rotCtx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
    rotCtx.restore();

    let targetCtx = rotCtx;
    let outW = working.width;
    let outH = working.height;
    const crop = normalizeCropBox(options.cropRect);
    if (crop) {
      const sx = Math.max(0, Math.floor(crop.x * working.width));
      const sy = Math.max(0, Math.floor(crop.y * working.height));
      outW = clampNumber(Math.round(crop.width * working.width), 1, working.width - sx);
      outH = clampNumber(Math.round(crop.height * working.height), 1, working.height - sy);
      targetCtx = acquireWhiteCtx(cropCanvas, outW, outH, 'region crop');
      targetCtx.drawImage(rotatedCanvas, sx, sy, outW, outH, 0, 0, outW, outH);
    }

    const { data } = targetCtx.getImageData(0, 0, outW, outH);
    return {
      rgba: preprocessRgbaForOcr(data, outW, outH, {
        grayscaleContrast: options.grayscaleContrast,
      }),
      width: outW,
      height: outH,
    };
  } finally {
    releaseCanvas(rotatedCanvas);
    releaseCanvas(cropCanvas);
  }
}
