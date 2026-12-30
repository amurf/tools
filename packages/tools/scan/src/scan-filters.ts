import { clampNumber } from '@tools/core';
import type { ScanFilterMode } from './homography.ts';

export interface ScanFilterOptions {
  readonly contrast?: number;
}

const clampByte = (v: number): number => Math.round(clampNumber(v, 0, 255));

const WINDOW_RATIOS: Readonly<Record<Exclude<ScanFilterMode, 'original'>, number>> = {
  bw: 0.14,
  grayscale: 0.16,
  color: 0.25,
};

function buildIntegralStats(channel: Float32Array, w: number, h: number) {
  const stride = w + 1;
  const sum = new Float64Array(stride * (h + 1));
  const sqSum = new Float64Array(stride * (h + 1));
  for (let y = 0; y < h; y += 1) {
    let [rSum, rSq] = [0, 0];
    for (let x = 0; x < w; x += 1) {
      const v = channel[y * w + x] ?? 0;
      rSum += v;
      rSq += v * v;
      sum[(y + 1) * stride + x + 1] = (sum[y * stride + x + 1] ?? 0) + rSum;
      sqSum[(y + 1) * stride + x + 1] = (sqSum[y * stride + x + 1] ?? 0) + rSq;
    }
  }
  return { sum, sqSum, stride };
}

const boxSum = (
  t: Float64Array,
  s: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number =>
  (t[(y1 + 1) * s + x1 + 1] ?? 0) -
  (t[y0 * s + x1 + 1] ?? 0) -
  (t[(y1 + 1) * s + x0] ?? 0) +
  (t[y0 * s + x0] ?? 0);

function estimatePaperWhitePoint(rgba: Uint8ClampedArray, luma: Float32Array, n: number) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i += 1) {
    const b = clampByte(luma[i] ?? 0);
    hist[b] = (hist[b] ?? 0) + 1;
  }
  const target = Math.max(1, Math.floor(n * 0.85));
  let [acc, cutoff] = [0, 200];
  for (let b = 0; b < 256; b += 1) {
    acc += hist[b] ?? 0;
    if (acc >= target) {
      cutoff = b;
      break;
    }
  }
  let [sR, sG, sB, cnt] = [0, 0, 0, 0];
  for (let i = 0; i < n; i += 1) {
    if ((luma[i] ?? 0) >= cutoff) {
      sR += rgba[i * 4] ?? 0;
      sG += rgba[i * 4 + 1] ?? 0;
      sB += rgba[i * 4 + 2] ?? 0;
      cnt += 1;
    }
  }
  if (cnt === 0) return { r: 240, g: 240, b: 240, luma: 240 };
  const [r, g, b] = [Math.max(48, sR / cnt), Math.max(48, sG / cnt), Math.max(48, sB / cnt)];
  return { r, g, b, luma: 0.299 * r + 0.587 * g + 0.114 * b };
}

export function applyScanFilter(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  mode: ScanFilterMode,
  options?: ScanFilterOptions,
): Uint8ClampedArray {
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);
  if (mode === 'original') {
    for (let i = 0; i < n; i += 1) {
      const idx = i * 4;
      out[idx] = rgba[idx] ?? 0;
      out[idx + 1] = rgba[idx + 1] ?? 0;
      out[idx + 2] = rgba[idx + 2] ?? 0;
      out[idx + 3] = 255;
    }
    return out;
  }

  const cNorm = clampNumber(options?.contrast ?? 50, 0, 100) / 100;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    luma[i] =
      0.299 * (rgba[i * 4] ?? 0) + 0.587 * (rgba[i * 4 + 1] ?? 0) + 0.114 * (rgba[i * 4 + 2] ?? 0);
  }

  const { sum, sqSum, stride } = buildIntegralStats(luma, width, height);
  const r = clampNumber(Math.round(Math.min(width, height) * WINDOW_RATIOS[mode]), 10, 48);
  const [k, stretch, sat] = [0.28 - cNorm * 0.2, 1.55 + cNorm * 1.1, 1.1 + cNorm * 0.3];
  const paper = mode === 'color' ? estimatePaperWhitePoint(rgba, luma, n) : null;
  const [wbR, wbG, wbB] = paper
    ? [Math.min(2.6, 248 / paper.r), Math.min(2.6, 248 / paper.g), Math.min(2.6, 248 / paper.b)]
    : [1, 1, 1];

  for (let y = 0; y < height; y += 1) {
    const [y0, y1] = [Math.max(0, y - r), Math.min(height - 1, y + r)];
    for (let x = 0; x < width; x += 1) {
      const [x0, x1] = [Math.max(0, x - r), Math.min(width - 1, x + r)];
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const mean = boxSum(sum, stride, x0, y0, x1, y1) / area;
      const std = Math.sqrt(
        Math.max(0, boxSum(sqSum, stride, x0, y0, x1, y1) / area - mean * mean),
      );
      const px = y * width + x;
      const idx = px * 4;

      if (mode === 'bw' || mode === 'grayscale') {
        const val =
          mode === 'bw'
            ? (luma[px] ?? 0) < mean * (1 + k * (std / 128 - 1))
              ? 0
              : 255
            : clampByte(
                255 - (255 - ((luma[px] ?? 0) / Math.max(24, mean + 0.65 * std)) * 255) * stretch,
              );
        out[idx] = val;
        out[idx + 1] = val;
        out[idx + 2] = val;
      } else {
        const gain = clampNumber((paper?.luma ?? 240) / Math.max(36, mean + 0.7 * std), 0.95, 1.85);
        const rB = Math.min(255, (rgba[idx] ?? 0) * wbR * gain);
        const gB = Math.min(255, (rgba[idx + 1] ?? 0) * wbG * gain);
        const bB = Math.min(255, (rgba[idx + 2] ?? 0) * wbB * gain);
        const gray = 0.299 * rB + 0.587 * gB + 0.114 * bB;
        out[idx] = clampByte(gray + (rB - gray) * sat);
        out[idx + 1] = clampByte(gray + (gB - gray) * sat);
        out[idx + 2] = clampByte(gray + (bB - gray) * sat);
      }
      out[idx + 3] = 255;
    }
  }
  return out;
}
