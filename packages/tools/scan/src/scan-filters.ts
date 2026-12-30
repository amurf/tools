import type { ScanFilterMode } from './homography.ts';

export interface ScanFilterOptions {
  /** Filter strength / contrast in 0..100 (default 50). */
  readonly contrast?: number;
}

function clampByte(value: number): number {
  if (value <= 0) return 0;
  if (value >= 255) return 255;
  return Math.round(value);
}

interface IntegralStats {
  readonly sum: Float64Array;
  readonly sqSum: Float64Array;
  readonly stride: number;
}

/**
 * Builds 1-padded summed-area tables (sum and sum-of-squares) for O(1) box mean/variance queries.
 */
function buildIntegralStats(channel: Float32Array, width: number, height: number): IntegralStats {
  const stride = width + 1;
  const size = stride * (height + 1);
  const sum = new Float64Array(size);
  const sqSum = new Float64Array(size);

  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    let rowSqSum = 0;
    const srcRow = y * width;
    const prevRow = y * stride;
    const currRow = (y + 1) * stride;

    for (let x = 0; x < width; x += 1) {
      const v = channel[srcRow + x] ?? 0;
      rowSum += v;
      rowSqSum += v * v;
      sum[currRow + x + 1] = (sum[prevRow + x + 1] ?? 0) + rowSum;
      sqSum[currRow + x + 1] = (sqSum[prevRow + x + 1] ?? 0) + rowSqSum;
    }
  }

  return { sum, sqSum, stride };
}

function queryBoxSum(
  table: Float64Array,
  stride: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const a = y0 * stride + x0;
  const b = y0 * stride + (x1 + 1);
  const c = (y1 + 1) * stride + x0;
  const d = (y1 + 1) * stride + (x1 + 1);
  return (table[d] ?? 0) - (table[b] ?? 0) - (table[c] ?? 0) + (table[a] ?? 0);
}

function computeWindowRadius(width: number, height: number, ratio: number): number {
  const minDim = Math.min(width, height);
  return Math.max(10, Math.min(48, Math.round(minDim * ratio)));
}

function extractLuminance(rgba: Uint8ClampedArray, pixelCount: number): Float32Array {
  const luma = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i += 1) {
    const idx = i * 4;
    luma[i] =
      0.299 * (rgba[idx] ?? 0) + 0.587 * (rgba[idx + 1] ?? 0) + 0.114 * (rgba[idx + 2] ?? 0);
  }
  return luma;
}

/**
 * Estimates the global paper white-point RGB by averaging the top ~15% brightest pixels.
 */
function estimatePaperWhitePoint(
  rgba: Uint8ClampedArray,
  luma: Float32Array,
  pixelCount: number,
): { readonly r: number; readonly g: number; readonly b: number; readonly luma: number } {
  const hist = new Uint32Array(256);
  for (let i = 0; i < pixelCount; i += 1) {
    hist[clampByte(luma[i] ?? 0)] = (hist[clampByte(luma[i] ?? 0)] ?? 0) + 1;
  }

  const targetCount = Math.max(1, Math.floor(pixelCount * 0.85));
  let acc = 0;
  let cutoff = 200;
  for (let bin = 0; bin < 256; bin += 1) {
    acc += hist[bin] ?? 0;
    if (acc >= targetCount) {
      cutoff = bin;
      break;
    }
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    if ((luma[i] ?? 0) >= cutoff) {
      const idx = i * 4;
      sumR += rgba[idx] ?? 0;
      sumG += rgba[idx + 1] ?? 0;
      sumB += rgba[idx + 2] ?? 0;
      count += 1;
    }
  }

  if (count === 0) {
    return { r: 240, g: 240, b: 240, luma: 240 };
  }
  const r = Math.max(48, sumR / count);
  const g = Math.max(48, sumG / count);
  const b = Math.max(48, sumB / count);
  return { r, g, b, luma: 0.299 * r + 0.587 * g + 0.114 * b };
}

/**
 * Applies a pure-TS paper scan cleanup filter to a rectified RGBA image buffer:
 * - `'bw'`: Sauvola local adaptive binarization removing uneven lighting/shadows.
 * - `'grayscale'`: Local illumination flattening + contrast stretch for receipts/faint ink.
 * - `'color'`: White-point balance + scalar local shadow lift preserving stamps & highlighters.
 * - `'original'`: Clean opaque copy without tonal processing.
 */
export function applyScanFilter(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  mode: ScanFilterMode,
  options?: ScanFilterOptions,
): Uint8ClampedArray {
  const pixelCount = width * height;
  const out = new Uint8ClampedArray(pixelCount * 4);
  const contrastNorm = Math.max(0, Math.min(100, options?.contrast ?? 50)) / 100;

  if (mode === 'original') {
    for (let i = 0; i < pixelCount; i += 1) {
      const idx = i * 4;
      out[idx] = rgba[idx] ?? 0;
      out[idx + 1] = rgba[idx + 1] ?? 0;
      out[idx + 2] = rgba[idx + 2] ?? 0;
      out[idx + 3] = 255;
    }
    return out;
  }

  const luma = extractLuminance(rgba, pixelCount);
  const { sum, sqSum, stride } = buildIntegralStats(luma, width, height);

  if (mode === 'bw') {
    const radius = computeWindowRadius(width, height, 0.14);
    const k = 0.28 - contrastNorm * 0.2; // default 50 -> k = 0.18
    const invR = 1 / 128;

    for (let y = 0; y < height; y += 1) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      for (let x = 0; x < width; x += 1) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(width - 1, x + radius);
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);

        const s1 = queryBoxSum(sum, stride, x0, y0, x1, y1);
        const s2 = queryBoxSum(sqSum, stride, x0, y0, x1, y1);
        const mean = s1 / area;
        const std = Math.sqrt(Math.max(0, s2 / area - mean * mean));

        const threshold = mean * (1 + k * (std * invR - 1));
        const px = y * width + x;
        const val = (luma[px] ?? 0) < threshold ? 0 : 255;
        const idx = px * 4;
        out[idx] = val;
        out[idx + 1] = val;
        out[idx + 2] = val;
        out[idx + 3] = 255;
      }
    }
    return out;
  }

  if (mode === 'grayscale') {
    const radius = computeWindowRadius(width, height, 0.16);
    const stretch = 1.55 + contrastNorm * 1.1; // default 50 -> 2.1

    for (let y = 0; y < height; y += 1) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      for (let x = 0; x < width; x += 1) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(width - 1, x + radius);
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);

        const s1 = queryBoxSum(sum, stride, x0, y0, x1, y1);
        const s2 = queryBoxSum(sqSum, stride, x0, y0, x1, y1);
        const mean = s1 / area;
        const std = Math.sqrt(Math.max(0, s2 / area - mean * mean));

        const localBg = Math.max(24, mean + 0.65 * std);
        const px = y * width + x;
        const flattened = ((luma[px] ?? 0) / localBg) * 255;
        const stretched = 255 - (255 - flattened) * stretch;
        const val = clampByte(stretched);
        const idx = px * 4;
        out[idx] = val;
        out[idx + 1] = val;
        out[idx + 2] = val;
        out[idx + 3] = 255;
      }
    }
    return out;
  }

  // Enhanced Color: global paper white-balance + wide-window scalar illumination lift
  // Preserves hue and chromatic saturation of colored stamps, ink, and highlighters.
  const paper = estimatePaperWhitePoint(rgba, luma, pixelCount);
  const wbR = Math.min(2.6, 248 / paper.r);
  const wbG = Math.min(2.6, 248 / paper.g);
  const wbB = Math.min(2.6, 248 / paper.b);
  const radius = computeWindowRadius(width, height, 0.25);
  const satBoost = 1.1 + contrastNorm * 0.3; // default 1.25

  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);

      const s1 = queryBoxSum(sum, stride, x0, y0, x1, y1);
      const s2 = queryBoxSum(sqSum, stride, x0, y0, x1, y1);
      const mean = s1 / area;
      const std = Math.sqrt(Math.max(0, s2 / area - mean * mean));
      const localPaperLuma = Math.max(36, mean + 0.7 * std);
      // Scalar shadow lift factor (1.0 in lit areas, > 1.0 in dim shadows)
      const shadowGain = Math.max(0.95, Math.min(1.85, paper.luma / localPaperLuma));

      const px = y * width + x;
      const idx = px * 4;
      const rBal = Math.min(255, (rgba[idx] ?? 0) * wbR * shadowGain);
      const gBal = Math.min(255, (rgba[idx + 1] ?? 0) * wbG * shadowGain);
      const bBal = Math.min(255, (rgba[idx + 2] ?? 0) * wbB * shadowGain);

      const gray = 0.299 * rBal + 0.587 * gBal + 0.114 * bBal;
      out[idx] = clampByte(gray + (rBal - gray) * satBoost);
      out[idx + 1] = clampByte(gray + (gBal - gray) * satBoost);
      out[idx + 2] = clampByte(gray + (bBal - gray) * satBoost);
      out[idx + 3] = 255;
    }
  }

  return out;
}
