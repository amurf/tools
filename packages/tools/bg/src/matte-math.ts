import { clampNumber, stripFileExtension } from '@tools/core';

export const U2NETP_INPUT_SIZE = 320;
const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

export type BgOutputFormat = 'png' | 'webp' | 'jpeg';
export type BgBackdropPreset = 'transparent' | 'white' | 'dark' | 'custom';

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}
export type BackdropConfig =
  | { readonly kind: 'transparent' }
  | { readonly kind: 'solid'; readonly color: RgbColor };
export interface RefineAlphaOptions {
  readonly threshold: number;
  readonly feather: number;
}
export interface AutoTrimOptions {
  readonly alphaCutoff?: number;
  readonly paddingPx?: number;
}
export interface TrimBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly isEmpty: boolean;
}
export interface CompositeCutoutOptions {
  readonly backdrop: BackdropConfig;
  readonly trim?: TrimBounds | null;
}
export interface CompositedCutout {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export const PRESET_BACKDROP_COLORS: Readonly<
  Record<Exclude<BgBackdropPreset, 'transparent' | 'custom'>, RgbColor>
> = {
  white: { r: 255, g: 255, b: 255 },
  dark: { r: 24, g: 24, b: 27 },
};

const bilinearStep = (src: number, dst: number): number =>
  src > 1 && dst > 1 ? (src - 1) / (dst - 1) : 0;

/** Bilinearly resizes RGBA to CHW float32 tensor with ImageNet normalization for u2netp.onnx. */
export function preprocessRgbaToU2NetTensor(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  size = U2NETP_INPUT_SIZE,
): Float32Array {
  const plane = size * size;
  const tensor = new Float32Array(3 * plane);
  const scaleX = bilinearStep(srcW, size);
  const scaleY = bilinearStep(srcH, size);

  for (let y = 0; y < size; y++) {
    const sy = y * scaleY;
    const y0 = Math.floor(sy);
    const fy = sy - y0;
    const row0 = y0 * srcW;
    const row1 = Math.min(srcH - 1, y0 + 1) * srcW;

    for (let x = 0; x < size; x++) {
      const sx = x * scaleX;
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;
      const i00 = (row0 + x0) * 4;
      const i10 = (row0 + x1) * 4;
      const i01 = (row1 + x0) * 4;
      const i11 = (row1 + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const out = y * size + x;

      for (let c = 0; c < 3; c++) {
        const v =
          ((rgba[i00 + c] ?? 0) * w00 +
            (rgba[i10 + c] ?? 0) * w10 +
            (rgba[i01 + c] ?? 0) * w01 +
            (rgba[i11 + c] ?? 0) * w11) /
          255;
        tensor[c * plane + out] = (v - (IMAGENET_MEAN[c] ?? 0)) / (IMAGENET_STD[c] ?? 1);
      }
    }
  }
  return tensor;
}

/** Min-max normalizes a raw u2netp float32 probability map to 0..255 without NaN on flat maps. */
export function normalizeU2NetOutputToMask(raw: Float32Array): Uint8ClampedArray {
  const len = raw.length;
  const mask = new Uint8ClampedArray(len);
  if (len === 0) return mask;

  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < len; i++) {
    const v = raw[i] ?? 0;
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return mask;

  const range = max - min;
  if (range < 1e-6) return mask.fill(Math.round(clampNumber(max, 0, 1) * 255));

  const inv = 255 / range;
  for (let i = 0; i < len; i++) {
    mask[i] = Math.round(clampNumber(((raw[i] ?? min) - min) * inv, 0, 255));
  }
  return mask;
}

/** Bilinearly upscales a single-channel 0..255 mask to target dimensions. */
export function upscaleMaskBilinear(
  mask: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  if (srcW === dstW && srcH === dstH) return new Uint8ClampedArray(mask);

  const out = new Uint8ClampedArray(dstW * dstH);
  const scaleX = bilinearStep(srcW, dstW);
  const scaleY = bilinearStep(srcH, dstH);

  for (let y = 0; y < dstH; y++) {
    const sy = y * scaleY;
    const y0 = Math.floor(sy);
    const fy = sy - y0;
    const row0 = y0 * srcW;
    const row1 = Math.min(srcH - 1, y0 + 1) * srcW;

    for (let x = 0; x < dstW; x++) {
      const sx = x * scaleX;
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;
      const v00 = mask[row0 + x0] ?? 0;
      const v01 = mask[row1 + x0] ?? 0;
      const top = v00 + ((mask[row0 + x1] ?? 0) - v00) * fx;
      const bot = v01 + ((mask[row1 + x1] ?? 0) - v01) * fx;
      out[y * dstW + x] = Math.round(top + (bot - top) * fy);
    }
  }
  return out;
}

function blurAxis1D(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  outer: number,
  inner: number,
  outerStride: number,
  innerStride: number,
  radius: number,
): void {
  const diameter = radius * 2 + 1;
  for (let o = 0; o < outer; o++) {
    const base = o * outerStride;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      sum += src[base + clampNumber(k, 0, inner - 1) * innerStride] ?? 0;
    }
    dst[base] = Math.round(sum / diameter);
    for (let i = 1; i < inner; i++) {
      const add = Math.min(inner - 1, i + radius) * innerStride;
      const rem = Math.max(0, i - radius - 1) * innerStride;
      sum += (src[base + add] ?? 0) - (src[base + rem] ?? 0);
      dst[base + i * innerStride] = Math.round(sum / diameter);
    }
  }
}

/** Applies soft mask threshold and optional edge feathering without re-running inference. */
export function refineAlphaMatte(
  upscaledMask: Uint8ClampedArray,
  width: number,
  height: number,
  options: RefineAlphaOptions,
): Uint8ClampedArray {
  const len = width * height;
  const norm = clampNumber(options.threshold, 0, 100) / 100;
  const low = Math.max(0, norm - 0.08);
  const high = Math.min(1, norm + 0.08);
  const span = Math.max(1e-4, high - low);

  const out = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i++) {
    const p = (upscaledMask[i] ?? 0) / 255;
    if (p <= low) out[i] = 0;
    else if (p >= high) out[i] = 255;
    else {
      const t = (p - low) / span;
      out[i] = Math.round(t * t * (3 - 2 * t) * 255);
    }
  }

  const radius = clampNumber(Math.round(options.feather), 0, 20);
  if (radius === 0 || (width <= 1 && height <= 1)) return out;

  const tmp = new Uint8ClampedArray(len);
  const pass1 = new Uint8ClampedArray(len);
  const pass2 = new Uint8ClampedArray(len);
  blurAxis1D(out, tmp, height, width, width, 1, radius);
  blurAxis1D(tmp, pass1, width, height, 1, width, radius);
  const r2 = Math.max(1, Math.floor(radius / 2));
  blurAxis1D(pass1, tmp, height, width, width, 1, r2);
  blurAxis1D(tmp, pass2, width, height, 1, width, r2);
  return pass2;
}

/** Computes the tight bounding box around non-transparent pixels with clamped padding. */
export function computeAutoTrimBounds(
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
  options: AutoTrimOptions = {},
): TrimBounds {
  const cutoff = clampNumber(Math.round(options.alphaCutoff ?? 16), 1, 255);
  const pad = Math.max(0, Math.round(options.paddingPx ?? 0));
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if ((alpha[row + x] ?? 0) >= cutoff) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return { x: 0, y: 0, width: Math.max(1, width), height: Math.max(1, height), isEmpty: true };
  }
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  return {
    x,
    y,
    width: Math.min(width - 1, maxX + pad) - x + 1,
    height: Math.min(height - 1, maxY + pad) - y + 1,
    isEmpty: false,
  };
}

/** Parses a `#RGB` or `#RRGGBB` CSS hex string into RGB channels, or `null` if invalid. */
export function parseHexColor(input: string): RgbColor | null {
  const raw = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(input.trim())?.[1];
  if (!raw) return null;
  const h = raw.length === 3 ? raw.replace(/./g, '$&$&') : raw;
  return {
    r: Number.parseInt(h.slice(0, 2), 16),
    g: Number.parseInt(h.slice(2, 4), 16),
    b: Number.parseInt(h.slice(4, 6), 16),
  };
}

/** Composites foreground RGBA + alpha onto a transparent or solid backdrop with optional crop. */
export function compositeCutoutRgba(
  src: Uint8ClampedArray,
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
  options: CompositeCutoutOptions,
): CompositedCutout {
  const trim = options.trim && !options.trim.isEmpty ? options.trim : null;
  const cropX = trim ? Math.max(0, trim.x) : 0;
  const cropY = trim ? Math.max(0, trim.y) : 0;
  const outW = trim ? clampNumber(trim.width, 1, width - cropX) : width;
  const outH = trim ? clampNumber(trim.height, 1, height - cropY) : height;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const solid = options.backdrop.kind === 'solid' ? options.backdrop.color : null;

  for (let y = 0; y < outH; y++) {
    const srcRow = (cropY + y) * width + cropX;
    const dstRow = y * outW;
    for (let x = 0; x < outW; x++) {
      const px = srcRow + x;
      const s = px * 4;
      const d = (dstRow + x) * 4;
      const a = alpha[px] ?? 0;

      if (!solid) {
        out[d] = src[s] ?? 0;
        out[d + 1] = src[s + 1] ?? 0;
        out[d + 2] = src[s + 2] ?? 0;
        out[d + 3] = a;
      } else {
        const inv = 255 - a;
        out[d] = Math.round(((src[s] ?? 0) * a + solid.r * inv) / 255);
        out[d + 1] = Math.round(((src[s + 1] ?? 0) * a + solid.g * inv) / 255);
        out[d + 2] = Math.round(((src[s + 2] ?? 0) * a + solid.b * inv) / 255);
        out[d + 3] = 255;
      }
    }
  }
  return { rgba: out, width: outW, height: outH };
}

export const buildCutoutFilename = (originalName: string, format: BgOutputFormat): string =>
  `${stripFileExtension(originalName) || 'image'}-cutout.${format === 'jpeg' ? 'jpg' : format}`;
