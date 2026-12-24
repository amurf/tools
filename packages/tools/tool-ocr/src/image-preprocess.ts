import {
  IOS_MAX_CANVAS_PIXELS,
  MOBILE_EDIT_MAX_EDGE_PX,
  type NormalizedBox,
  type QuarterTurnDegrees,
} from '@suite/core';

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

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function normalizeCropBox(box: NormalizedBox | null): NormalizedBox | null {
  if (!box) return null;
  const x0 = clamp01(box.x);
  const y0 = clamp01(box.y);
  const x1 = clamp01(box.x + box.width);
  const y1 = clamp01(box.y + box.height);
  const width = Math.round((x1 - x0) * 10_000) / 10_000;
  const height = Math.round((y1 - y0) * 10_000) / 10_000;
  if (width < MIN_CROP_SPAN || height < MIN_CROP_SPAN) {
    return null;
  }
  return {
    x: Math.round(x0 * 10_000) / 10_000,
    y: Math.round(y0 * 10_000) / 10_000,
    width,
    height,
  };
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

  let scale = 1;
  const longest = Math.max(safeW, safeH);
  if (longest > maxEdge) {
    scale = Math.min(scale, maxEdge / longest);
  }
  const pixels = safeW * safeH;
  if (pixels * scale * scale > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / pixels));
  }

  if (scale >= 1) {
    return { width: safeW, height: safeH, scale: 1, wasClamped: false };
  }

  return {
    width: Math.max(1, Math.floor(safeW * scale)),
    height: Math.max(1, Math.floor(safeH * scale)),
    scale,
    wasClamped: true,
  };
}

/**
 * Prepares RGBA pixels for Tesseract LSTM OCR:
 * - Always composites semi-transparent pixels onto pure white so transparent PNGs remain legible.
 * - When `grayscaleContrast` is enabled, converts to Rec.709 luminance and applies a robust
 *   2nd–98th percentile contrast stretch to boost dim phone photos and shadowed receipts.
 */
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
      if (a === 255) {
        out[o] = rgba[o] ?? 255;
        out[o + 1] = rgba[o + 1] ?? 255;
        out[o + 2] = rgba[o + 2] ?? 255;
        out[o + 3] = 255;
      } else {
        const inv = 255 - a;
        out[o] = Math.round(((rgba[o] ?? 0) * a + 255 * inv) / 255);
        out[o + 1] = Math.round(((rgba[o + 1] ?? 0) * a + 255 * inv) / 255);
        out[o + 2] = Math.round(((rgba[o + 2] ?? 0) * a + 255 * inv) / 255);
        out[o + 3] = 255;
      }
    }
    return out;
  }

  const luma = new Uint8Array(pixelCount);
  const hist = new Uint32Array(256);

  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    const a = rgba[o + 3] ?? 255;
    let r = rgba[o] ?? 255;
    let g = rgba[o + 1] ?? 255;
    let b = rgba[o + 2] ?? 255;
    if (a < 255) {
      const inv = 255 - a;
      r = Math.round((r * a + 255 * inv) / 255);
      g = Math.round((g * a + 255 * inv) / 255);
      b = Math.round((b * a + 255 * inv) / 255);
    }
    const y = Math.max(0, Math.min(255, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
    luma[i] = y;
    hist[y] = (hist[y] ?? 0) + 1;
  }

  const lowTarget = Math.floor(pixelCount * 0.02);
  const highTarget = Math.ceil(pixelCount * 0.98);

  let low = 0;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v] ?? 0;
    if (acc > lowTarget) {
      low = v;
      break;
    }
  }

  let high = 255;
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v] ?? 0;
    if (acc >= highTarget) {
      high = v;
      break;
    }
  }

  const span = high - low;
  const stretch = span >= 12;

  for (let i = 0; i < pixelCount; i++) {
    const rawY = luma[i] ?? 255;
    let mapped = rawY;
    if (stretch) {
      const norm = Math.max(0, Math.min(1, (rawY - low) / span));
      mapped = Math.round(norm * 255);
    }
    const o = i * 4;
    out[o] = mapped;
    out[o + 1] = mapped;
    out[o + 2] = mapped;
    out[o + 3] = 255;
  }

  return out;
}

export function releaseCanvasElement(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Draws an image/canvas with rotation + optional normalized region crop onto a clamped
 * temporary canvas, extracts RGBA, applies preprocessing, and immediately zeroes the canvas.
 */
export function renderSourceToOcrRgba(
  source: HTMLImageElement | HTMLCanvasElement,
  options: RenderToOcrRgbaOptions,
): PreparedOcrBitmap {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const quarterTurn = options.rotation === 90 || options.rotation === 270;
  const rotW = quarterTurn ? srcH : srcW;
  const rotH = quarterTurn ? srcW : srcH;

  const rotatedCanvas = document.createElement('canvas');
  const cropCanvas = document.createElement('canvas');
  try {
    const working = computeOcrWorkingDimensions(rotW, rotH, options.isMobile);
    rotatedCanvas.width = working.width;
    rotatedCanvas.height = working.height;
    const rotCtx = rotatedCanvas.getContext('2d', { willReadFrequently: true });
    if (!rotCtx) {
      throw new Error('Could not acquire 2D canvas context for OCR preprocessing.');
    }

    rotCtx.fillStyle = '#ffffff';
    rotCtx.fillRect(0, 0, working.width, working.height);
    rotCtx.save();
    rotCtx.translate(working.width / 2, working.height / 2);
    rotCtx.rotate((options.rotation * Math.PI) / 180);
    const drawW = quarterTurn ? working.height : working.width;
    const drawH = quarterTurn ? working.width : working.height;
    rotCtx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
    rotCtx.restore();

    const crop = normalizeCropBox(options.cropRect);
    let targetCtx = rotCtx;
    let outW = working.width;
    let outH = working.height;

    if (crop) {
      const sx = Math.max(0, Math.floor(crop.x * working.width));
      const sy = Math.max(0, Math.floor(crop.y * working.height));
      const sw = Math.max(1, Math.min(working.width - sx, Math.round(crop.width * working.width)));
      const sh = Math.max(
        1,
        Math.min(working.height - sy, Math.round(crop.height * working.height)),
      );
      cropCanvas.width = sw;
      cropCanvas.height = sh;
      const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
      if (!cropCtx) {
        throw new Error('Could not acquire 2D canvas context for region crop.');
      }
      cropCtx.fillStyle = '#ffffff';
      cropCtx.fillRect(0, 0, sw, sh);
      cropCtx.drawImage(rotatedCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      targetCtx = cropCtx;
      outW = sw;
      outH = sh;
    }

    const imageData = targetCtx.getImageData(0, 0, outW, outH);
    const processed = preprocessRgbaForOcr(imageData.data, outW, outH, {
      grayscaleContrast: options.grayscaleContrast,
    });
    return {
      rgba: processed,
      width: outW,
      height: outH,
    };
  } finally {
    releaseCanvasElement(rotatedCanvas);
    releaseCanvasElement(cropCanvas);
  }
}
