import { IOS_MAX_CANVAS_PIXELS } from '@tools/core';

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

/**
 * Quadrilateral corners ordered clockwise from top-left:
 * `[topLeft, topRight, bottomRight, bottomLeft]`.
 */
export type QuadCorners = readonly [Point2D, Point2D, Point2D, Point2D];

/**
 * Row-major 3x3 projective homography matrix `[h0..h8]` with `h8 = 1`.
 */
export type HomographyMatrix = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export type ScanPagePreset = 'auto' | 'a4' | 'letter' | 'receipt' | 'id-card';
export type ScanFilterMode = 'bw' | 'grayscale' | 'color' | 'original';
export type ScanPdfPageSize = 'a4' | 'letter' | 'fit';
export type ScanExportFormat = 'pdf' | 'jpeg' | 'png';

export interface QuadValidationResult {
  readonly valid: boolean;
  readonly reason?: string;
}

export interface RectifiedDimensions {
  readonly width: number;
  readonly height: number;
  readonly wasClamped: boolean;
}

export const DEFAULT_SCAN_QUAD: QuadCorners = [
  { x: 0.08, y: 0.08 },
  { x: 0.92, y: 0.08 },
  { x: 0.92, y: 0.92 },
  { x: 0.08, y: 0.92 },
];

export const DESKTOP_MAX_SHORT_EDGE = 2480;
export const DESKTOP_MAX_LONG_EDGE = 3508;
export const MOBILE_MAX_SHORT_EDGE = 1654;
export const MOBILE_MAX_LONG_EDGE = 2339;

const PRESET_ASPECT_RATIOS: Readonly<Record<Exclude<ScanPagePreset, 'auto'>, number>> = {
  a4: 1 / Math.SQRT2, // width / height (~0.7071)
  letter: 8.5 / 11, // ~0.7727
  receipt: 1 / 2.2, // tall narrow receipt (~0.4545)
  'id-card': 85.6 / 53.98, // ISO/IEC 7810 ID-1 landscape (~1.5858)
};

function isFinitePoint(pt: Point2D): boolean {
  return Number.isFinite(pt.x) && Number.isFinite(pt.y);
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function cross2D(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/**
 * Validates that a 4-point quadrilateral has finite coordinates, non-trivial edge lengths,
 * non-zero area, and strict convexity (rejecting collinear and bow-tie/self-intersecting quads).
 */
export function validateQuad(quad: QuadCorners): QuadValidationResult {
  const [p0, p1, p2, p3] = quad;
  if (!isFinitePoint(p0) || !isFinitePoint(p1) || !isFinitePoint(p2) || !isFinitePoint(p3)) {
    return { valid: false, reason: 'Corner coordinates must be finite numbers.' };
  }

  const e0 = dist(p0, p1);
  const e1 = dist(p1, p2);
  const e2 = dist(p2, p3);
  const e3 = dist(p3, p0);
  const perimeter = e0 + e1 + e2 + e3;
  if (perimeter <= 1e-4) {
    return { valid: false, reason: 'Selected corners are collapsed into a point.' };
  }

  const minEdge = Math.min(e0, e1, e2, e3);
  if (minEdge < perimeter * 0.01) {
    return { valid: false, reason: 'Selected quad has a degenerate edge.' };
  }

  const crosses = [
    cross2D(p0, p1, p2),
    cross2D(p1, p2, p3),
    cross2D(p2, p3, p0),
    cross2D(p3, p0, p1),
  ];

  // Signed shoelace area (2 * area)
  const area2 = Math.abs(
    p0.x * p1.y -
      p1.x * p0.y +
      p1.x * p2.y -
      p2.x * p1.y +
      p2.x * p3.y -
      p3.x * p2.y +
      p3.x * p0.y -
      p0.x * p3.y,
  );
  const minArea2 = perimeter * perimeter * 1e-4;
  if (area2 < minArea2) {
    return { valid: false, reason: 'Selected corners are collinear or nearly flat.' };
  }

  const signEps = minArea2 * 0.05;
  const allPos = crosses.every((c) => c > signEps);
  const allNeg = crosses.every((c) => c < -signEps);
  if (!allPos && !allNeg) {
    return { valid: false, reason: 'Selected corners must form a convex quadrilateral.' };
  }

  return { valid: true };
}

/**
 * Solves an 8x8 linear system `A * x = b` via Gaussian elimination with partial pivoting.
 */
function solveLinearSystem8x8(matrix: number[][], rhs: number[]): number[] | null {
  const n = 8;
  const aug: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    const row = matrix[i];
    const bVal = rhs[i];
    if (!row || bVal === undefined) return null;
    aug.push([...row, bVal]);
  }

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let pivotAbs = Math.abs(aug[col]?.[col] ?? 0);
    for (let row = col + 1; row < n; row += 1) {
      const candidate = Math.abs(aug[row]?.[col] ?? 0);
      if (candidate > pivotAbs) {
        pivotAbs = candidate;
        pivotRow = row;
      }
    }

    if (!Number.isFinite(pivotAbs) || pivotAbs < 1e-10) {
      return null;
    }

    if (pivotRow !== col) {
      const tmp = aug[col];
      const swap = aug[pivotRow];
      if (!tmp || !swap) return null;
      aug[col] = swap;
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col];
    const pivotVal = pivot?.[col];
    if (!pivot || pivotVal === undefined) return null;

    for (let j = col; j <= n; j += 1) {
      pivot[j] = (pivot[j] ?? 0) / pivotVal;
    }

    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const target = aug[row];
      const factor = target?.[col];
      if (!target || factor === undefined || factor === 0) continue;
      for (let j = col; j <= n; j += 1) {
        target[j] = (target[j] ?? 0) - factor * (pivot[j] ?? 0);
      }
    }
  }

  const solution: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const val = aug[i]?.[n];
    if (val === undefined || !Number.isFinite(val)) {
      return null;
    }
    solution.push(val);
  }
  return solution;
}

/**
 * Solves the 3x3 projective homography mapping `src` quadrilateral corners onto `dst`.
 * Returns `null` if either quad is degenerate/non-convex or the linear system is singular.
 */
export function solveHomography(src: QuadCorners, dst: QuadCorners): HomographyMatrix | null {
  if (!validateQuad(src).valid || !validateQuad(dst).valid) {
    return null;
  }

  const a: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i += 1) {
    const s = src[i];
    const d = dst[i];
    if (!s || !d) return null;
    a.push([s.x, s.y, 1, 0, 0, 0, -d.x * s.x, -d.x * s.y]);
    b.push(d.x);
    a.push([0, 0, 0, s.x, s.y, 1, -d.y * s.x, -d.y * s.y]);
    b.push(d.y);
  }

  const h = solveLinearSystem8x8(a, b);
  if (h?.length !== 8) {
    return null;
  }

  const [h0, h1, h2, h3, h4, h5, h6, h7] = h;
  if (
    h0 === undefined ||
    h1 === undefined ||
    h2 === undefined ||
    h3 === undefined ||
    h4 === undefined ||
    h5 === undefined ||
    h6 === undefined ||
    h7 === undefined
  ) {
    return null;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7, 1];
}

/**
 * Applies a 3x3 projective homography matrix to a 2D point.
 */
export function applyHomography(matrix: HomographyMatrix, point: Point2D): Point2D {
  const denom = matrix[6] * point.x + matrix[7] * point.y + matrix[8];
  if (!Number.isFinite(denom) || Math.abs(denom) < 1e-12) {
    return { x: Number.NaN, y: Number.NaN };
  }
  const x = (matrix[0] * point.x + matrix[1] * point.y + matrix[2]) / denom;
  const y = (matrix[3] * point.x + matrix[4] * point.y + matrix[5]) / denom;
  return { x, y };
}

/**
 * Converts a normalized (0..1) quad into pixel coordinates for a source image.
 */
export function normalizedQuadToPixels(
  quadNorm: QuadCorners,
  width: number,
  height: number,
): QuadCorners {
  const maxX = Math.max(1, width - 1);
  const maxY = Math.max(1, height - 1);
  return [
    { x: quadNorm[0].x * maxX, y: quadNorm[0].y * maxY },
    { x: quadNorm[1].x * maxX, y: quadNorm[1].y * maxY },
    { x: quadNorm[2].x * maxX, y: quadNorm[2].y * maxY },
    { x: quadNorm[3].x * maxX, y: quadNorm[3].y * maxY },
  ];
}

function rotateNormPointClockwise90(pt: Point2D): Point2D {
  return {
    x: Math.max(0, Math.min(1, 1 - pt.y)),
    y: Math.max(0, Math.min(1, pt.x)),
  };
}

/**
 * Rotates normalized (0..1) quadrilateral corners 90 degrees clockwise while maintaining
 * canonical `[TL, TR, BR, BL]` corner order.
 */
export function rotateQuadClockwise90(quad: QuadCorners): QuadCorners {
  return [
    rotateNormPointClockwise90(quad[3]),
    rotateNormPointClockwise90(quad[0]),
    rotateNormPointClockwise90(quad[1]),
    rotateNormPointClockwise90(quad[2]),
  ];
}

/**
 * Computes rectified output pixel dimensions from the selected pixel quad and preset,
 * clamped to desktop (<= 2480x3508) or mobile (<= 1654x2339) and <= 16 MP hard caps.
 */
export function computeRectifiedDimensions(
  srcQuadPx: QuadCorners,
  preset: ScanPagePreset,
  options: {
    readonly isMobile: boolean;
    readonly maxPixels?: number;
    readonly maxLongEdge?: number;
  },
): RectifiedDimensions {
  const topW = dist(srcQuadPx[0], srcQuadPx[1]);
  const bottomW = dist(srcQuadPx[3], srcQuadPx[2]);
  const leftH = dist(srcQuadPx[0], srcQuadPx[3]);
  const rightH = dist(srcQuadPx[1], srcQuadPx[2]);

  const rawW = Math.max(16, Math.round(Math.max(topW, bottomW)));
  const rawH = Math.max(16, Math.round(Math.max(leftH, rightH)));

  let targetW = rawW;
  let targetH = rawH;

  if (preset !== 'auto') {
    const presetRatio = PRESET_ASPECT_RATIOS[preset];
    // Preserve portrait vs landscape orientation for A4/Letter when user scanned sideways
    const effectiveRatio =
      preset === 'a4' || preset === 'letter'
        ? rawW > rawH
          ? 1 / presetRatio
          : presetRatio
        : presetRatio;
    const area = rawW * rawH;
    targetW = Math.max(16, Math.round(Math.sqrt(area * effectiveRatio)));
    targetH = Math.max(16, Math.round(targetW / effectiveRatio));
  }

  const maxShort = options.isMobile ? MOBILE_MAX_SHORT_EDGE : DESKTOP_MAX_SHORT_EDGE;
  const maxLong = Math.min(
    options.maxLongEdge ?? (options.isMobile ? MOBILE_MAX_LONG_EDGE : DESKTOP_MAX_LONG_EDGE),
    options.isMobile ? MOBILE_MAX_LONG_EDGE : DESKTOP_MAX_LONG_EDGE,
  );
  const maxPixels = Math.min(options.maxPixels ?? IOS_MAX_CANVAS_PIXELS, IOS_MAX_CANVAS_PIXELS);

  const isLandscape = targetW > targetH;
  const boundW = isLandscape ? maxLong : maxShort;
  const boundH = isLandscape ? maxShort : maxLong;

  let scale = 1;
  if (targetW > boundW) {
    scale = Math.min(scale, boundW / targetW);
  }
  if (targetH > boundH) {
    scale = Math.min(scale, boundH / targetH);
  }
  if (targetW * scale * (targetH * scale) > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / (targetW * targetH)));
  }

  const wasClamped = scale < 0.9999;
  const width = Math.max(16, Math.min(boundW, Math.round(targetW * scale)));
  const height = Math.max(16, Math.min(boundH, Math.round(targetH * scale)));

  return { width, height, wasClamped };
}

/**
 * Rectifies a skewed quadrilateral region from `srcRgba` into an axis-aligned `dstWidth x dstHeight`
 * RGBA buffer using inverse projective homography and bilinear interpolation.
 */
export function dewarpRgba(
  srcRgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  srcQuadPx: QuadCorners,
  dstWidth: number,
  dstHeight: number,
): Uint8ClampedArray {
  const validation = validateQuad(srcQuadPx);
  if (!validation.valid) {
    throw new Error(validation.reason ?? 'Selected corners must form a valid convex quad.');
  }
  if (srcWidth < 2 || srcHeight < 2 || dstWidth < 2 || dstHeight < 2) {
    throw new Error('Source and destination dimensions must be at least 2x2 pixels.');
  }

  const dstRect: QuadCorners = [
    { x: 0, y: 0 },
    { x: dstWidth - 1, y: 0 },
    { x: dstWidth - 1, y: dstHeight - 1 },
    { x: 0, y: dstHeight - 1 },
  ];

  // Inverse homography maps destination pixel (dx, dy) -> source pixel (sx, sy)
  const invH = solveHomography(dstRect, srcQuadPx);
  if (!invH) {
    throw new Error('Selected corners form a degenerate homography.');
  }

  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = invH;
  const out = new Uint8ClampedArray(dstWidth * dstHeight * 4);
  const maxSrcX = srcWidth - 1;
  const maxSrcY = srcHeight - 1;

  for (let dy = 0; dy < dstHeight; dy += 1) {
    const rowNumeratorX = h1 * dy + h2;
    const rowNumeratorY = h4 * dy + h5;
    const rowDenom = h7 * dy + h8;
    const dstRowOffset = dy * dstWidth * 4;

    for (let dx = 0; dx < dstWidth; dx += 1) {
      const w = h6 * dx + rowDenom;
      const sxRaw = (h0 * dx + rowNumeratorX) / w;
      const syRaw = (h3 * dx + rowNumeratorY) / w;

      const sx = sxRaw < 0 ? 0 : sxRaw > maxSrcX ? maxSrcX : sxRaw;
      const sy = syRaw < 0 ? 0 : syRaw > maxSrcY ? maxSrcY : syRaw;

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = x0 < maxSrcX ? x0 + 1 : maxSrcX;
      const y1 = y0 < maxSrcY ? y0 + 1 : maxSrcY;

      const fx = sx - x0;
      const fy = sy - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcWidth + x0) * 4;
      const i10 = (y0 * srcWidth + x1) * 4;
      const i01 = (y1 * srcWidth + x0) * 4;
      const i11 = (y1 * srcWidth + x1) * 4;
      const dstIdx = dstRowOffset + dx * 4;

      out[dstIdx] = Math.round(
        (srcRgba[i00] ?? 0) * w00 +
          (srcRgba[i10] ?? 0) * w10 +
          (srcRgba[i01] ?? 0) * w01 +
          (srcRgba[i11] ?? 0) * w11,
      );
      out[dstIdx + 1] = Math.round(
        (srcRgba[i00 + 1] ?? 0) * w00 +
          (srcRgba[i10 + 1] ?? 0) * w10 +
          (srcRgba[i01 + 1] ?? 0) * w01 +
          (srcRgba[i11 + 1] ?? 0) * w11,
      );
      out[dstIdx + 2] = Math.round(
        (srcRgba[i00 + 2] ?? 0) * w00 +
          (srcRgba[i10 + 2] ?? 0) * w10 +
          (srcRgba[i01 + 2] ?? 0) * w01 +
          (srcRgba[i11 + 2] ?? 0) * w11,
      );
      out[dstIdx + 3] = 255;
    }
  }

  return out;
}

/**
 * Lightweight edge-contrast document corner suggestion heuristic (zero vision libs).
 * Downsamples to <= 160px, estimates background vs. foreground paper luminance contrast,
 * and returns the extreme diagonal corners of foreground pixels, falling back cleanly
 * to `DEFAULT_SCAN_QUAD` when contrast is flat or ambiguous.
 */
export function suggestDocumentQuad(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): QuadCorners {
  if (width < 16 || height < 16 || rgba.length < width * height * 4) {
    return DEFAULT_SCAN_QUAD;
  }

  const maxGrid = 128;
  const scale = Math.min(1, maxGrid / Math.max(width, height));
  const gw = Math.max(16, Math.round(width * scale));
  const gh = Math.max(16, Math.round(height * scale));
  const luma = new Float32Array(gw * gh);

  for (let gy = 0; gy < gh; gy += 1) {
    const sy = Math.min(height - 1, Math.floor((gy / gh) * height));
    for (let gx = 0; gx < gw; gx += 1) {
      const sx = Math.min(width - 1, Math.floor((gx / gw) * width));
      const idx = (sy * width + sx) * 4;
      luma[gy * gw + gx] =
        0.299 * (rgba[idx] ?? 0) + 0.587 * (rgba[idx + 1] ?? 0) + 0.114 * (rgba[idx + 2] ?? 0);
    }
  }

  // Estimate border background luminance and interior center paper luminance
  let borderSum = 0;
  let borderCount = 0;
  const borderBand = Math.max(2, Math.floor(Math.min(gw, gh) * 0.06));
  for (let y = 0; y < gh; y += 1) {
    for (let x = 0; x < gw; x += 1) {
      if (x < borderBand || x >= gw - borderBand || y < borderBand || y >= gh - borderBand) {
        borderSum += luma[y * gw + x] ?? 0;
        borderCount += 1;
      }
    }
  }

  let centerSum = 0;
  let centerCount = 0;
  const cx0 = Math.floor(gw * 0.3);
  const cx1 = Math.ceil(gw * 0.7);
  const cy0 = Math.floor(gh * 0.3);
  const cy1 = Math.ceil(gh * 0.7);
  for (let y = cy0; y < cy1; y += 1) {
    for (let x = cx0; x < cx1; x += 1) {
      centerSum += luma[y * gw + x] ?? 0;
      centerCount += 1;
    }
  }

  const borderMean = borderCount > 0 ? borderSum / borderCount : 0;
  const centerMean = centerCount > 0 ? centerSum / centerCount : 0;
  const contrastDelta = Math.abs(centerMean - borderMean);

  // If image has low foreground/background contrast, fall back to clean inset default
  if (contrastDelta < 28) {
    return DEFAULT_SCAN_QUAD;
  }

  const threshold = (borderMean + centerMean) * 0.5;
  const paperIsBrighter = centerMean > borderMean;

  let tlBest = Infinity;
  let trBest = -Infinity;
  let brBest = -Infinity;
  let blBest = Infinity;

  let tl: Point2D | null = null;
  let tr: Point2D | null = null;
  let br: Point2D | null = null;
  let bl: Point2D | null = null;
  let fgCount = 0;

  for (let y = 1; y < gh - 1; y += 1) {
    for (let x = 1; x < gw - 1; x += 1) {
      const v = luma[y * gw + x] ?? 0;
      const isFg = paperIsBrighter ? v > threshold : v < threshold;
      if (!isFg) continue;
      fgCount += 1;

      const sum = x + y;
      const diff = x - y;
      if (sum < tlBest) {
        tlBest = sum;
        tl = { x: x / (gw - 1), y: y / (gh - 1) };
      }
      if (diff > trBest) {
        trBest = diff;
        tr = { x: x / (gw - 1), y: y / (gh - 1) };
      }
      if (sum > brBest) {
        brBest = sum;
        br = { x: x / (gw - 1), y: y / (gh - 1) };
      }
      if (diff < blBest) {
        blBest = diff;
        bl = { x: x / (gw - 1), y: y / (gh - 1) };
      }
    }
  }

  const coverage = fgCount / (gw * gh);
  if (coverage < 0.08 || coverage > 0.94 || !tl || !tr || !br || !bl) {
    return DEFAULT_SCAN_QUAD;
  }

  const candidate: QuadCorners = [tl, tr, br, bl];
  if (!validateQuad(candidate).valid) {
    return DEFAULT_SCAN_QUAD;
  }
  return candidate;
}
