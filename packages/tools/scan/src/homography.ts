import { clampNumber, IOS_MAX_CANVAS_PIXELS } from '@tools/core';

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export type QuadCorners = readonly [Point2D, Point2D, Point2D, Point2D];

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
  a4: 1 / Math.SQRT2,
  letter: 8.5 / 11,
  receipt: 1 / 2.2,
  'id-card': 85.6 / 53.98,
};

const dist = (a: Point2D, b: Point2D): number => Math.hypot(b.x - a.x, b.y - a.y);

export function validateQuad(quad: QuadCorners): QuadValidationResult {
  if (!quad.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
    return { valid: false, reason: 'Corner coordinates must be finite numbers.' };
  }

  let [perimeter, minEdge, signedArea2] = [0, Infinity, 0];
  const crosses: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    if (!a || !b || !c) return { valid: false, reason: 'Missing corner.' };
    const edge = dist(a, b);
    perimeter += edge;
    if (edge < minEdge) minEdge = edge;
    signedArea2 += a.x * b.y - b.x * a.y;
    crosses.push((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  }

  if (perimeter <= 1e-4) {
    return { valid: false, reason: 'Selected corners are collapsed into a point.' };
  }
  if (minEdge < perimeter * 0.01) {
    return { valid: false, reason: 'Selected quad has a degenerate edge.' };
  }
  const minArea2 = perimeter * perimeter * 1e-4;
  if (Math.abs(signedArea2) < minArea2) {
    return { valid: false, reason: 'Selected corners are collinear or nearly flat.' };
  }
  const eps = minArea2 * 0.05;
  if (!crosses.every((c) => c > eps) && !crosses.every((c) => c < -eps)) {
    return { valid: false, reason: 'Selected corners must form a convex quadrilateral.' };
  }
  return { valid: true };
}

function solveLinearSystem8x8(aug: Float64Array): Float64Array | null {
  const n = 8;
  const stride = 9;
  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let pivotAbs = Math.abs(aug[col * stride + col] ?? 0);
    for (let row = col + 1; row < n; row += 1) {
      const cand = Math.abs(aug[row * stride + col] ?? 0);
      if (cand > pivotAbs) {
        pivotAbs = cand;
        pivotRow = row;
      }
    }
    if (!Number.isFinite(pivotAbs) || pivotAbs < 1e-10) return null;

    if (pivotRow !== col) {
      for (let j = col; j <= n; j += 1) {
        const tmp = aug[col * stride + j] ?? 0;
        aug[col * stride + j] = aug[pivotRow * stride + j] ?? 0;
        aug[pivotRow * stride + j] = tmp;
      }
    }

    const pivotVal = aug[col * stride + col] ?? 0;
    for (let j = col; j <= n; j += 1)
      aug[col * stride + j] = (aug[col * stride + j] ?? 0) / pivotVal;

    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = aug[row * stride + col] ?? 0;
      if (factor === 0) continue;
      for (let j = col; j <= n; j += 1) {
        aug[row * stride + j] =
          (aug[row * stride + j] ?? 0) - factor * (aug[col * stride + j] ?? 0);
      }
    }
  }

  const sol = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const val = aug[i * stride + n] ?? Number.NaN;
    if (!Number.isFinite(val)) return null;
    sol[i] = val;
  }
  return sol;
}

export function solveHomography(src: QuadCorners, dst: QuadCorners): HomographyMatrix | null {
  if (!validateQuad(src).valid || !validateQuad(dst).valid) return null;
  const aug = new Float64Array(8 * 9);
  for (let i = 0; i < 4; i += 1) {
    const s = src[i];
    const d = dst[i];
    if (!s || !d) return null;
    aug.set([s.x, s.y, 1, 0, 0, 0, -d.x * s.x, -d.x * s.y, d.x], i * 18);
    aug.set([0, 0, 0, s.x, s.y, 1, -d.y * s.x, -d.y * s.y, d.y], i * 18 + 9);
  }
  const h = solveLinearSystem8x8(aug);
  if (!h) return null;
  const [h0 = 0, h1 = 0, h2 = 0, h3 = 0, h4 = 0, h5 = 0, h6 = 0, h7 = 0] = h;
  return [h0, h1, h2, h3, h4, h5, h6, h7, 1];
}

export function applyHomography(m: HomographyMatrix, pt: Point2D): Point2D {
  const denom = m[6] * pt.x + m[7] * pt.y + m[8];
  if (!Number.isFinite(denom) || Math.abs(denom) < 1e-12) return { x: Number.NaN, y: Number.NaN };
  return {
    x: (m[0] * pt.x + m[1] * pt.y + m[2]) / denom,
    y: (m[3] * pt.x + m[4] * pt.y + m[5]) / denom,
  };
}

export function normalizedQuadToPixels(
  quadNorm: QuadCorners,
  width: number,
  height: number,
): QuadCorners {
  const [mx, my] = [Math.max(1, width - 1), Math.max(1, height - 1)];
  const toPx = (p: Point2D): Point2D => ({ x: p.x * mx, y: p.y * my });
  return [toPx(quadNorm[0]), toPx(quadNorm[1]), toPx(quadNorm[2]), toPx(quadNorm[3])];
}

const rotPt90 = (p: Point2D): Point2D => ({
  x: clampNumber(1 - p.y, 0, 1),
  y: clampNumber(p.x, 0, 1),
});

export const rotateQuadClockwise90 = (q: QuadCorners): QuadCorners => [
  rotPt90(q[3]),
  rotPt90(q[0]),
  rotPt90(q[1]),
  rotPt90(q[2]),
];

export function computeRectifiedDimensions(
  q: QuadCorners,
  preset: ScanPagePreset,
  options: {
    readonly isMobile: boolean;
    readonly maxPixels?: number;
    readonly maxLongEdge?: number;
  },
): RectifiedDimensions {
  const rawW = Math.max(16, Math.round(Math.max(dist(q[0], q[1]), dist(q[3], q[2]))));
  const rawH = Math.max(16, Math.round(Math.max(dist(q[0], q[3]), dist(q[1], q[2]))));

  let [targetW, targetH] = [rawW, rawH];
  if (preset !== 'auto') {
    const ratio = PRESET_ASPECT_RATIOS[preset];
    const eff = (preset === 'a4' || preset === 'letter') && rawW > rawH ? 1 / ratio : ratio;
    targetW = Math.max(16, Math.round(Math.sqrt(rawW * rawH * eff)));
    targetH = Math.max(16, Math.round(targetW / eff));
  }

  const maxShort = options.isMobile ? MOBILE_MAX_SHORT_EDGE : DESKTOP_MAX_SHORT_EDGE;
  const capLong = options.isMobile ? MOBILE_MAX_LONG_EDGE : DESKTOP_MAX_LONG_EDGE;
  const maxLong = Math.min(options.maxLongEdge ?? capLong, capLong);
  const maxPixels = Math.min(options.maxPixels ?? IOS_MAX_CANVAS_PIXELS, IOS_MAX_CANVAS_PIXELS);
  const [boundW, boundH] = targetW > targetH ? [maxLong, maxShort] : [maxShort, maxLong];

  let scale = Math.min(1, boundW / targetW, boundH / targetH);
  if (targetW * scale * (targetH * scale) > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / (targetW * targetH)));
  }

  return {
    width: Math.max(16, Math.min(boundW, Math.round(targetW * scale))),
    height: Math.max(16, Math.min(boundH, Math.round(targetH * scale))),
    wasClamped: scale < 0.9999,
  };
}

export function dewarpRgba(
  srcRgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  srcQuadPx: QuadCorners,
  dstWidth: number,
  dstHeight: number,
): Uint8ClampedArray {
  const check = validateQuad(srcQuadPx);
  if (!check.valid)
    throw new Error(check.reason ?? 'Selected corners must form a valid convex quad.');
  if (srcWidth < 2 || srcHeight < 2 || dstWidth < 2 || dstHeight < 2) {
    throw new Error('Source and destination dimensions must be at least 2x2 pixels.');
  }

  const invH = solveHomography(
    [
      { x: 0, y: 0 },
      { x: dstWidth - 1, y: 0 },
      { x: dstWidth - 1, y: dstHeight - 1 },
      { x: 0, y: dstHeight - 1 },
    ],
    srcQuadPx,
  );
  if (!invH) throw new Error('Selected corners form a degenerate homography.');

  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = invH;
  const out = new Uint8ClampedArray(dstWidth * dstHeight * 4);
  const [maxX, maxY] = [srcWidth - 1, srcHeight - 1];

  for (let dy = 0; dy < dstHeight; dy += 1) {
    const [rowX, rowY, rowW, dstRow] = [
      h1 * dy + h2,
      h4 * dy + h5,
      h7 * dy + h8,
      dy * dstWidth * 4,
    ];
    for (let dx = 0; dx < dstWidth; dx += 1) {
      const w = h6 * dx + rowW;
      const sx = clampNumber((h0 * dx + rowX) / w, 0, maxX);
      const sy = clampNumber((h3 * dx + rowY) / w, 0, maxY);
      const [x0, y0] = [Math.floor(sx), Math.floor(sy)];
      const [x1, y1] = [x0 < maxX ? x0 + 1 : maxX, y0 < maxY ? y0 + 1 : maxY];
      const [fx, fy] = [sx - x0, sy - y0];
      const [w00, w10, w01, w11] = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
      const [i00, i10, i01, i11] = [
        (y0 * srcWidth + x0) * 4,
        (y0 * srcWidth + x1) * 4,
        (y1 * srcWidth + x0) * 4,
        (y1 * srcWidth + x1) * 4,
      ];
      const dstIdx = dstRow + dx * 4;
      for (let c = 0; c < 3; c += 1) {
        out[dstIdx + c] = Math.round(
          (srcRgba[i00 + c] ?? 0) * w00 +
            (srcRgba[i10 + c] ?? 0) * w10 +
            (srcRgba[i01 + c] ?? 0) * w01 +
            (srcRgba[i11 + c] ?? 0) * w11,
        );
      }
      out[dstIdx + 3] = 255;
    }
  }
  return out;
}

export function suggestDocumentQuad(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): QuadCorners {
  if (width < 16 || height < 16 || rgba.length < width * height * 4) return DEFAULT_SCAN_QUAD;

  const scale = Math.min(1, 128 / Math.max(width, height));
  const [gw, gh] = [
    Math.max(16, Math.round(width * scale)),
    Math.max(16, Math.round(height * scale)),
  ];
  const luma = new Float32Array(gw * gh);
  const band = Math.max(2, Math.floor(Math.min(gw, gh) * 0.06));
  const [cx0, cx1, cy0, cy1] = [
    Math.floor(gw * 0.3),
    Math.ceil(gw * 0.7),
    Math.floor(gh * 0.3),
    Math.ceil(gh * 0.7),
  ];

  let [borderSum, borderCount, centerSum, centerCount] = [0, 0, 0, 0];
  for (let y = 0; y < gh; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y / gh) * height));
    for (let x = 0; x < gw; x += 1) {
      const idx = (sy * width + Math.min(width - 1, Math.floor((x / gw) * width))) * 4;
      const v =
        0.299 * (rgba[idx] ?? 0) + 0.587 * (rgba[idx + 1] ?? 0) + 0.114 * (rgba[idx + 2] ?? 0);
      luma[y * gw + x] = v;
      if (x < band || x >= gw - band || y < band || y >= gh - band) {
        borderSum += v;
        borderCount += 1;
      }
      if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) {
        centerSum += v;
        centerCount += 1;
      }
    }
  }

  const borderMean = borderCount > 0 ? borderSum / borderCount : 0;
  const centerMean = centerCount > 0 ? centerSum / centerCount : 0;
  if (Math.abs(centerMean - borderMean) < 28) return DEFAULT_SCAN_QUAD;

  const threshold = (borderMean + centerMean) * 0.5;
  const brighter = centerMean > borderMean;
  let [tlB, trB, brB, blB, fg] = [Infinity, -Infinity, -Infinity, Infinity, 0];
  let [tl, tr, br, bl]: [Point2D | null, Point2D | null, Point2D | null, Point2D | null] = [
    null,
    null,
    null,
    null,
  ];

  for (let y = 1; y < gh - 1; y += 1) {
    for (let x = 1; x < gw - 1; x += 1) {
      const v = luma[y * gw + x] ?? 0;
      if (brighter ? v <= threshold : v >= threshold) continue;
      fg += 1;
      const [sum, diff] = [x + y, x - y];
      if (sum < tlB) [tlB, tl] = [sum, { x: x / (gw - 1), y: y / (gh - 1) }];
      if (diff > trB) [trB, tr] = [diff, { x: x / (gw - 1), y: y / (gh - 1) }];
      if (sum > brB) [brB, br] = [sum, { x: x / (gw - 1), y: y / (gh - 1) }];
      if (diff < blB) [blB, bl] = [diff, { x: x / (gw - 1), y: y / (gh - 1) }];
    }
  }

  const cov = fg / (gw * gh);
  if (cov < 0.08 || cov > 0.94 || !tl || !tr || !br || !bl) return DEFAULT_SCAN_QUAD;
  const cand: QuadCorners = [tl, tr, br, bl];
  return validateQuad(cand).valid ? cand : DEFAULT_SCAN_QUAD;
}
