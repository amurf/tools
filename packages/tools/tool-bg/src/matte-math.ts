export const U2NETP_INPUT_SIZE = 320;

const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

export type BgOutputFormat = 'png' | 'webp' | 'jpeg';

export type BgBackdropPreset = 'transparent' | 'white' | 'light' | 'dark' | 'custom';

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export type BackdropConfig =
  | { readonly kind: 'transparent' }
  | { readonly kind: 'solid'; readonly color: RgbColor };

export interface RefineAlphaOptions {
  /** Threshold percentage in 0..100 (default 50). Higher removes more background. */
  readonly threshold: number;
  /** Edge feather radius in pixels (0..20). */
  readonly feather: number;
}

export interface AutoTrimOptions {
  /** Alpha value (0..255) at or above which a pixel counts as foreground. */
  readonly alphaCutoff?: number;
  /** Optional symmetric padding in pixels around the tight foreground bounding box. */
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
  light: { r: 244, g: 244, b: 245 },
  dark: { r: 24, g: 24, b: 27 },
};

/**
 * Resizes RGBA pixels to `modelSize x modelSize` using bilinear sampling and converts to
 * CHW float32 tensor with ImageNet mean/std normalization expected by `u2netp.onnx`.
 */
export function preprocessRgbaToU2NetTensor(
  rgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  modelSize = U2NETP_INPUT_SIZE,
): Float32Array {
  const planeSize = modelSize * modelSize;
  const tensor = new Float32Array(3 * planeSize);
  const scaleX = srcWidth > 1 && modelSize > 1 ? (srcWidth - 1) / (modelSize - 1) : 0;
  const scaleY = srcHeight > 1 && modelSize > 1 ? (srcHeight - 1) / (modelSize - 1) : 0;

  for (let y = 0; y < modelSize; y++) {
    const sy = y * scaleY;
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcHeight - 1, y0 + 1);
    const fy = sy - y0;
    const row0 = y0 * srcWidth;
    const row1 = y1 * srcWidth;

    for (let x = 0; x < modelSize; x++) {
      const sx = x * scaleX;
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcWidth - 1, x0 + 1);
      const fx = sx - x0;

      const idx00 = (row0 + x0) * 4;
      const idx10 = (row0 + x1) * 4;
      const idx01 = (row1 + x0) * 4;
      const idx11 = (row1 + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const r =
        ((rgba[idx00] ?? 0) * w00 +
          (rgba[idx10] ?? 0) * w10 +
          (rgba[idx01] ?? 0) * w01 +
          (rgba[idx11] ?? 0) * w11) /
        255;
      const g =
        ((rgba[idx00 + 1] ?? 0) * w00 +
          (rgba[idx10 + 1] ?? 0) * w10 +
          (rgba[idx01 + 1] ?? 0) * w01 +
          (rgba[idx11 + 1] ?? 0) * w11) /
        255;
      const b =
        ((rgba[idx00 + 2] ?? 0) * w00 +
          (rgba[idx10 + 2] ?? 0) * w10 +
          (rgba[idx01 + 2] ?? 0) * w01 +
          (rgba[idx11 + 2] ?? 0) * w11) /
        255;

      const outOffset = y * modelSize + x;
      tensor[outOffset] = (r - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
      tensor[planeSize + outOffset] = (g - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
      tensor[2 * planeSize + outOffset] = (b - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
    }
  }

  return tensor;
}

/**
 * Min-max normalizes a raw `u2netp` float32 probability map to `0..255`.
 * Safely handles constant/flat outputs without producing NaN.
 */
export function normalizeU2NetOutputToMask(rawOutput: Float32Array): Uint8ClampedArray {
  const len = rawOutput.length;
  const mask = new Uint8ClampedArray(len);
  if (len === 0) return mask;

  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < len; i++) {
    const v = rawOutput[i] ?? 0;
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }

  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return mask;
  }

  const range = max - min;
  if (range < 1e-6) {
    const clamped = Math.round(Math.max(0, Math.min(1, max)) * 255);
    mask.fill(clamped);
    return mask;
  }

  const invRange = 255 / range;
  for (let i = 0; i < len; i++) {
    const v = rawOutput[i] ?? min;
    mask[i] = Math.round(Math.max(0, Math.min(255, (v - min) * invRange)));
  }

  return mask;
}

/**
 * Smoothly bilinearly upscales a single-channel 0..255 probability mask to target dimensions.
 */
export function upscaleMaskBilinear(
  mask: Uint8ClampedArray,
  maskWidth: number,
  maskHeight: number,
  targetWidth: number,
  targetHeight: number,
): Uint8ClampedArray {
  if (maskWidth === targetWidth && maskHeight === targetHeight) {
    return new Uint8ClampedArray(mask);
  }

  const out = new Uint8ClampedArray(targetWidth * targetHeight);
  const scaleX = targetWidth > 1 && maskWidth > 1 ? (maskWidth - 1) / (targetWidth - 1) : 0;
  const scaleY = targetHeight > 1 && maskHeight > 1 ? (maskHeight - 1) / (targetHeight - 1) : 0;

  for (let y = 0; y < targetHeight; y++) {
    const sy = y * scaleY;
    const y0 = Math.floor(sy);
    const y1 = Math.min(maskHeight - 1, y0 + 1);
    const fy = sy - y0;
    const row0 = y0 * maskWidth;
    const row1 = y1 * maskWidth;

    for (let x = 0; x < targetWidth; x++) {
      const sx = x * scaleX;
      const x0 = Math.floor(sx);
      const x1 = Math.min(maskWidth - 1, x0 + 1);
      const fx = sx - x0;

      const v00 = mask[row0 + x0] ?? 0;
      const v10 = mask[row0 + x1] ?? 0;
      const v01 = mask[row1 + x0] ?? 0;
      const v11 = mask[row1 + x1] ?? 0;

      const top = v00 + (v10 - v00) * fx;
      const bottom = v01 + (v11 - v01) * fx;
      out[y * targetWidth + x] = Math.round(top + (bottom - top) * fy);
    }
  }

  return out;
}

/**
 * Separable O(W*H) running-sum box blur over a single-channel byte plane.
 */
function boxBlurAlphaPass(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
): void {
  const temp = new Uint8ClampedArray(width * height);
  const diameter = radius * 2 + 1;

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const cx = Math.max(0, Math.min(width - 1, k));
      sum += src[rowOffset + cx] ?? 0;
    }
    temp[rowOffset] = Math.round(sum / diameter);

    for (let x = 1; x < width; x++) {
      const removeX = Math.max(0, x - radius - 1);
      const addX = Math.min(width - 1, x + radius);
      sum += (src[rowOffset + addX] ?? 0) - (src[rowOffset + removeX] ?? 0);
      temp[rowOffset + x] = Math.round(sum / diameter);
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const cy = Math.max(0, Math.min(height - 1, k));
      sum += temp[cy * width + x] ?? 0;
    }
    dst[x] = Math.round(sum / diameter);

    for (let y = 1; y < height; y++) {
      const removeY = Math.max(0, y - radius - 1);
      const addY = Math.min(height - 1, y + radius);
      sum += (temp[addY * width + x] ?? 0) - (temp[removeY * width + x] ?? 0);
      dst[y * width + x] = Math.round(sum / diameter);
    }
  }
}

/**
 * Applies soft mask threshold and optional edge feathering instantaneously without re-running ML inference.
 */
export function refineAlphaMatte(
  upscaledMask: Uint8ClampedArray,
  width: number,
  height: number,
  options: RefineAlphaOptions,
): Uint8ClampedArray {
  const len = width * height;
  const thresholdNorm = Math.max(0, Math.min(100, options.threshold)) / 100;
  // Soft transition band around the threshold preserves anti-aliased hair/edges while responding cleanly
  const halfBand = 0.08;
  const low = Math.max(0, thresholdNorm - halfBand);
  const high = Math.min(1, thresholdNorm + halfBand);
  const span = Math.max(1e-4, high - low);

  const thresholded = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i++) {
    const p = (upscaledMask[i] ?? 0) / 255;
    if (p <= low) {
      thresholded[i] = 0;
    } else if (p >= high) {
      thresholded[i] = 255;
    } else {
      const t = (p - low) / span;
      // Smoothstep curve for natural edge falloff
      const smooth = t * t * (3 - 2 * t);
      thresholded[i] = Math.round(smooth * 255);
    }
  }

  const radius = Math.max(0, Math.min(20, Math.round(options.feather)));
  if (radius === 0 || (width <= 1 && height <= 1)) {
    return thresholded;
  }

  // Two-pass box blur approximates a smooth Gaussian feather while staying O(W*H)
  const pass1 = new Uint8ClampedArray(len);
  const pass2 = new Uint8ClampedArray(len);
  boxBlurAlphaPass(thresholded, pass1, width, height, radius);
  boxBlurAlphaPass(pass1, pass2, width, height, Math.max(1, Math.floor(radius / 2)));
  return pass2;
}

/**
 * Computes the tight bounding box around non-transparent pixels with optional clamped padding.
 * Safely returns the full frame with `isEmpty: true` when the mask is completely transparent.
 */
export function computeAutoTrimBounds(
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
  options: AutoTrimOptions = {},
): TrimBounds {
  const cutoff = Math.max(1, Math.min(255, Math.round(options.alphaCutoff ?? 16)));
  const padding = Math.max(0, Math.round(options.paddingPx ?? 0));

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      if ((alpha[rowOffset + x] ?? 0) >= cutoff) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return {
      x: 0,
      y: 0,
      width: Math.max(1, width),
      height: Math.max(1, height),
      isEmpty: true,
    };
  }

  const x0 = Math.max(0, minX - padding);
  const y0 = Math.max(0, minY - padding);
  const x1 = Math.min(width - 1, maxX + padding);
  const y1 = Math.min(height - 1, maxY + padding);

  return {
    x: x0,
    y: y0,
    width: x1 - x0 + 1,
    height: y1 - y0 + 1,
    isEmpty: false,
  };
}

/**
 * Parses a `#RGB` or `#RRGGBB` CSS hex string into RGB channels, or returns `null` if invalid.
 */
export function parseHexColor(input: string): RgbColor | null {
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = Number.parseInt((cleaned[0] ?? '0') + (cleaned[0] ?? '0'), 16);
    const g = Number.parseInt((cleaned[1] ?? '0') + (cleaned[1] ?? '0'), 16);
    const b = Number.parseInt((cleaned[2] ?? '0') + (cleaned[2] ?? '0'), 16);
    return { r, g, b };
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    return { r, g, b };
  }
  return null;
}

/**
 * Composites foreground RGBA + refined alpha matte onto either transparent or solid color backdrop,
 * optionally cropping to `trim` bounds.
 */
export function compositeCutoutRgba(
  sourceRgba: Uint8ClampedArray,
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
  options: CompositeCutoutOptions,
): CompositedCutout {
  const cropX = options.trim && !options.trim.isEmpty ? Math.max(0, options.trim.x) : 0;
  const cropY = options.trim && !options.trim.isEmpty ? Math.max(0, options.trim.y) : 0;
  const outW =
    options.trim && !options.trim.isEmpty
      ? Math.max(1, Math.min(width - cropX, options.trim.width))
      : width;
  const outH =
    options.trim && !options.trim.isEmpty
      ? Math.max(1, Math.min(height - cropY, options.trim.height))
      : height;

  const out = new Uint8ClampedArray(outW * outH * 4);
  const isSolid = options.backdrop.kind === 'solid';
  const bgR = isSolid ? options.backdrop.color.r : 0;
  const bgG = isSolid ? options.backdrop.color.g : 0;
  const bgB = isSolid ? options.backdrop.color.b : 0;

  for (let y = 0; y < outH; y++) {
    const sy = cropY + y;
    const srcRow = sy * width;
    const dstRow = y * outW;

    for (let x = 0; x < outW; x++) {
      const sx = cropX + x;
      const pixelIndex = srcRow + sx;
      const srcOffset = pixelIndex * 4;
      const dstOffset = (dstRow + x) * 4;
      const a = alpha[pixelIndex] ?? 0;

      if (!isSolid) {
        out[dstOffset] = sourceRgba[srcOffset] ?? 0;
        out[dstOffset + 1] = sourceRgba[srcOffset + 1] ?? 0;
        out[dstOffset + 2] = sourceRgba[srcOffset + 2] ?? 0;
        out[dstOffset + 3] = a;
      } else {
        const invA = 255 - a;
        out[dstOffset] = Math.round(((sourceRgba[srcOffset] ?? 0) * a + bgR * invA) / 255);
        out[dstOffset + 1] = Math.round(((sourceRgba[srcOffset + 1] ?? 0) * a + bgG * invA) / 255);
        out[dstOffset + 2] = Math.round(((sourceRgba[srcOffset + 2] ?? 0) * a + bgB * invA) / 255);
        out[dstOffset + 3] = 255;
      }
    }
  }

  return { rgba: out, width: outW, height: outH };
}

export function buildCutoutFilename(originalName: string, format: BgOutputFormat): string {
  const base = originalName.replace(/\.[^.]+$/, '') || 'image';
  const ext = format === 'jpeg' ? 'jpg' : format;
  return `${base}-cutout.${ext}`;
}
