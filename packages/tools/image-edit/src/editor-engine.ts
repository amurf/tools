import {
  clampNumber,
  MOBILE_EDIT_MAX_EDGE_PX,
  releaseCanvas,
  rotateClockwise90,
  rotateNormalizedBox90,
  type NormalizedBox,
  type QuarterTurnDegrees,
} from '@tools/core';

export type EditToolMode =
  | 'redact-box'
  | 'redact-blur'
  | 'redact-pixelate'
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'line'
  | 'text'
  | 'crop';

export interface NormalizedPoint {
  readonly x: number;
  readonly y: number;
}
export type NormalizedRect = NormalizedBox;

export type CanvasOperation =
  | {
      readonly kind: 'redact-box' | 'redact-blur' | 'redact-pixelate';
      readonly rect: NormalizedRect;
    }
  | {
      readonly kind: 'rect' | 'ellipse';
      readonly rect: NormalizedRect;
      readonly color: string;
      readonly thickness: number;
    }
  | {
      readonly kind: 'arrow' | 'line';
      readonly from: NormalizedPoint;
      readonly to: NormalizedPoint;
      readonly color: string;
      readonly thickness: number;
    }
  | {
      readonly kind: 'text';
      readonly at: NormalizedPoint;
      readonly text: string;
      readonly color: string;
      readonly thickness: number;
    };

export interface EditorStateSnapshot {
  readonly rotation: 0 | 90 | 180 | 270;
  readonly flipH: boolean;
  readonly flipV: boolean;
  readonly crop: NormalizedRect | null;
  readonly operations: readonly CanvasOperation[];
}

export interface HistoryStack<T> {
  readonly present: T;
  readonly past: readonly T[];
  readonly future: readonly T[];
}

export const INITIAL_EDITOR_STATE: EditorStateSnapshot = {
  rotation: 0,
  flipH: false,
  flipV: false,
  crop: null,
  operations: [],
};

export const CURATED_MARKUP_COLORS: readonly { readonly hex: string; readonly label: string }[] = [
  { hex: '#dc2626', label: 'Red' },
  { hex: '#09090b', label: 'Black' },
  { hex: '#fafafa', label: 'White' },
  { hex: '#d97706', label: 'Amber' },
  { hex: '#15803d', label: 'Green' },
];

export const CURATED_THICKNESSES: readonly { readonly value: number; readonly label: string }[] = [
  { value: 2, label: 'Thin' },
  { value: 4, label: 'Medium' },
  { value: 8, label: 'Thick' },
];

export const hasAnyVisualEdits = (s: EditorStateSnapshot): boolean =>
  s.rotation !== 0 || s.flipH || s.flipV || s.crop !== null || s.operations.length > 0;

export function normalizeRectFromPoints(a: NormalizedPoint, b: NormalizedPoint): NormalizedRect {
  const x1 = clampNumber(Math.min(a.x, b.x), 0, 1);
  const y1 = clampNumber(Math.min(a.y, b.y), 0, 1);
  return {
    x: x1,
    y: y1,
    width: clampNumber(Math.max(a.x, b.x), 0, 1) - x1,
    height: clampNumber(Math.max(a.y, b.y), 0, 1) - y1,
  };
}

export const rotateClockwise = (r: QuarterTurnDegrees): QuarterTurnDegrees => rotateClockwise90(r);

const remapOps = (
  ops: readonly CanvasOperation[],
  mapPt: (pt: NormalizedPoint) => NormalizedPoint,
  mapRect: (rect: NormalizedRect) => NormalizedRect,
): CanvasOperation[] =>
  ops.map((op): CanvasOperation =>
    'from' in op
      ? { ...op, from: mapPt(op.from), to: mapPt(op.to) }
      : 'at' in op
        ? { ...op, at: mapPt(op.at) }
        : { ...op, rect: mapRect(op.rect) },
  );

export const remapOperationsForRotate90 = (ops: readonly CanvasOperation[]): CanvasOperation[] =>
  remapOps(ops, (p) => ({ x: 1 - p.y, y: p.x }), rotateNormalizedBox90);

export const remapOperationsForFlipH = (ops: readonly CanvasOperation[]): CanvasOperation[] =>
  remapOps(
    ops,
    (p) => ({ x: 1 - p.x, y: p.y }),
    (r) => ({ ...r, x: Math.max(0, 1 - (r.x + r.width)) }),
  );

export const remapOperationsForFlipV = (ops: readonly CanvasOperation[]): CanvasOperation[] =>
  remapOps(
    ops,
    (p) => ({ x: p.x, y: 1 - p.y }),
    (r) => ({ ...r, y: Math.max(0, 1 - (r.y + r.height)) }),
  );

export function remapOperationsForCrop(
  ops: readonly CanvasOperation[],
  crop: NormalizedRect,
): CanvasOperation[] {
  if (crop.width <= 0 || crop.height <= 0) return [...ops];
  const mapPt = (p: NormalizedPoint): NormalizedPoint => ({
    x: (p.x - crop.x) / crop.width,
    y: (p.y - crop.y) / crop.height,
  });
  const out: CanvasOperation[] = [];
  for (const op of ops) {
    if ('from' in op) {
      out.push({ ...op, from: mapPt(op.from), to: mapPt(op.to) });
    } else if ('at' in op) {
      const at = mapPt(op.at);
      if (at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1) out.push({ ...op, at });
    } else {
      const x1 = Math.max(crop.x, op.rect.x);
      const y1 = Math.max(crop.y, op.rect.y);
      const x2 = Math.min(crop.x + crop.width, op.rect.x + op.rect.width);
      const y2 = Math.min(crop.y + crop.height, op.rect.y + op.rect.height);
      if (x2 > x1 && y2 > y1) {
        out.push({
          ...op,
          rect: {
            x: (x1 - crop.x) / crop.width,
            y: (y1 - crop.y) / crop.height,
            width: (x2 - x1) / crop.width,
            height: (y2 - y1) / crop.height,
          },
        });
      }
    }
  }
  return out;
}

export function computeWorkingCanvasSize(
  w: number,
  h: number,
  isMobile: boolean,
): { readonly width: number; readonly height: number; readonly scaledForMobile: boolean } {
  if (w <= 0 || h <= 0) return { width: 0, height: 0, scaledForMobile: false };
  const maxEdge = Math.max(w, h);
  if (isMobile && maxEdge > MOBILE_EDIT_MAX_EDGE_PX) {
    const scale = MOBILE_EDIT_MAX_EDGE_PX / maxEdge;
    return {
      width: Math.max(1, Math.round(w * scale)),
      height: Math.max(1, Math.round(h * scale)),
      scaledForMobile: true,
    };
  }
  return { width: w, height: h, scaledForMobile: false };
}

export const createHistory = <T>(present: T): HistoryStack<T> => ({
  present,
  past: [],
  future: [],
});
export const pushHistory = <T>(s: HistoryStack<T>, present: T): HistoryStack<T> => ({
  present,
  past: [...s.past.slice(-39), s.present],
  future: [],
});
export function undoHistory<T>(s: HistoryStack<T>): HistoryStack<T> {
  const present = s.past[s.past.length - 1];
  return present === undefined
    ? s
    : { present, past: s.past.slice(0, -1), future: [s.present, ...s.future] };
}
export function redoHistory<T>(s: HistoryStack<T>): HistoryStack<T> {
  const present = s.future[0];
  return present === undefined
    ? s
    : { present, past: [...s.past, s.present], future: s.future.slice(1) };
}

function clampRegion(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const rx = Math.max(0, Math.floor(x));
  const ry = Math.max(0, Math.floor(y));
  const rw = Math.max(1, Math.min(ctx.canvas.width - rx, Math.ceil(w)));
  const rh = Math.max(1, Math.min(ctx.canvas.height - ry, Math.ceil(h)));
  return rw > 0 && rh > 0 ? { rx, ry, rw, rh } : null;
}

function applyPixelate(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  block: number,
): void {
  const reg = clampRegion(ctx, x, y, w, h);
  if (!reg) return;
  const { rx, ry, rw, rh } = reg;
  const imgData = ctx.getImageData(rx, ry, rw, rh);
  const { data } = imgData;
  const step = Math.max(4, Math.round(block));

  for (let by = 0; by < rh; by += step) {
    for (let bx = 0; bx < rw; bx += step) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      const yMax = Math.min(rh, by + step);
      const xMax = Math.min(rw, bx + step);
      for (let py = by; py < yMax; py++) {
        for (let px = bx; px < xMax; px++) {
          const i = (py * rw + px) * 4;
          r += data[i] ?? 0;
          g += data[i + 1] ?? 0;
          b += data[i + 2] ?? 0;
          a += data[i + 3] ?? 255;
          n += 1;
        }
      }
      const avg = [Math.round(r / n), Math.round(g / n), Math.round(b / n), Math.round(a / n)];
      for (let py = by; py < yMax; py++) {
        for (let px = bx; px < xMax; px++) data.set(avg, (py * rw + px) * 4);
      }
    }
  }
  ctx.putImageData(imgData, rx, ry);
}

function applyBlur(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const reg = clampRegion(ctx, x, y, w, h);
  if (!reg) return;
  const { rx, ry, rw, rh } = reg;
  const temp = document.createElement('canvas');
  const scale = clampNumber(1 / Math.max(4, radius), 0.06, 0.22);
  const sw = Math.max(2, Math.round(rw * scale));
  const sh = Math.max(2, Math.round(rh * scale));
  temp.width = sw;
  temp.height = sh;
  try {
    const tctx = temp.getContext('2d');
    if (!tctx) return;
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(ctx.canvas, rx, ry, rw, rh, 0, 0, sw, sh);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(temp, 0, 0, sw, sh, rx, ry, rw, rh);
    ctx.restore();
  } finally {
    releaseCanvas(temp);
  }
}

function drawOperation(
  ctx: CanvasRenderingContext2D,
  op: CanvasOperation,
  w: number,
  h: number,
): void {
  const u = Math.max(1, Math.min(w, h) / 600);
  if ('rect' in op) {
    const rx = op.rect.x * w;
    const ry = op.rect.y * h;
    const rw = op.rect.width * w;
    const rh = op.rect.height * h;
    if ('color' in op) {
      ctx.strokeStyle = op.color;
      ctx.lineWidth = op.thickness * u;
      if (op.kind === 'rect') {
        ctx.strokeRect(rx, ry, rw, rh);
      } else {
        ctx.beginPath();
        ctx.ellipse(
          rx + rw / 2,
          ry + rh / 2,
          Math.max(1, rw / 2),
          Math.max(1, rh / 2),
          0,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
      }
    } else if (op.kind === 'redact-box') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(rx, ry, rw, rh);
    } else if (op.kind === 'redact-pixelate') {
      applyPixelate(ctx, rx, ry, rw, rh, Math.max(8, 12 * u));
    } else {
      applyBlur(ctx, rx, ry, rw, rh, Math.max(8, 10 * u));
    }
    return;
  }

  if ('from' in op) {
    const x1 = op.from.x * w;
    const y1 = op.from.y * h;
    const x2 = op.to.x * w;
    const y2 = op.to.y * h;
    const lw = op.thickness * u;
    ctx.strokeStyle = op.color;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    if (op.kind === 'arrow') {
      const len = Math.max(12, lw * 4);
      const ang = Math.atan2(y2 - y1, x2 - x1);
      ctx.fillStyle = op.color;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - len * Math.cos(ang - Math.PI / 6), y2 - len * Math.sin(ang - Math.PI / 6));
      ctx.lineTo(x2 - len * Math.cos(ang + Math.PI / 6), y2 - len * Math.sin(ang + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    }
    return;
  }

  ctx.font = `600 ${Math.max(14, Math.round((12 + op.thickness * 3) * u))}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textBaseline = 'top';
  ctx.fillStyle = op.color;
  ctx.fillText(op.text, op.at.x * w, op.at.y * h);
}

export function renderEditedCanvas(
  canvas: HTMLCanvasElement,
  sourceImage: HTMLImageElement,
  state: EditorStateSnapshot,
  options: {
    readonly isMobile: boolean;
    readonly draftOp?: CanvasOperation | null;
    readonly draftCropRect?: NormalizedRect | null;
  },
): { readonly width: number; readonly height: number; readonly scaledForMobile: boolean } {
  const clamped = computeWorkingCanvasSize(
    sourceImage.naturalWidth,
    sourceImage.naturalHeight,
    options.isMobile,
  );
  if (clamped.width <= 0 || clamped.height <= 0) {
    releaseCanvas(canvas);
    return clamped;
  }

  const quarter = state.rotation === 90 || state.rotation === 270;
  const fullW = quarter ? clamped.height : clamped.width;
  const fullH = quarter ? clamped.width : clamped.height;

  const base = document.createElement('canvas');
  base.width = fullW;
  base.height = fullH;
  try {
    const bctx = base.getContext('2d');
    if (!bctx) return clamped;
    bctx.save();
    bctx.translate(fullW / 2, fullH / 2);
    bctx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
    bctx.rotate((state.rotation * Math.PI) / 180);
    bctx.drawImage(
      sourceImage,
      -clamped.width / 2,
      -clamped.height / 2,
      clamped.width,
      clamped.height,
    );
    bctx.restore();

    const { crop } = state;
    const sx = crop ? Math.round(crop.x * fullW) : 0;
    const sy = crop ? Math.round(crop.y * fullH) : 0;
    const sw = crop ? Math.max(1, Math.round(crop.width * fullW)) : fullW;
    const sh = crop ? Math.max(1, Math.round(crop.height * fullH)) : fullH;

    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { width: sw, height: sh, scaledForMobile: clamped.scaledForMobile };

    ctx.clearRect(0, 0, sw, sh);
    ctx.drawImage(base, sx, sy, sw, sh, 0, 0, sw, sh);
    for (const op of state.operations) drawOperation(ctx, op, sw, sh);
    if (options.draftOp) drawOperation(ctx, options.draftOp, sw, sh);

    const dc = options.draftCropRect;
    if (dc && dc.width > 0.01 && dc.height > 0.01) {
      const [cx, cy, cw, ch] = [dc.x * sw, dc.y * sh, dc.width * sw, dc.height * sh];
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fillRect(0, 0, sw, cy);
      ctx.fillRect(0, cy + ch, sw, sh - (cy + ch));
      ctx.fillRect(0, cy, cx, ch);
      ctx.fillRect(cx + cw, cy, sw - (cx + cw), ch);
      ctx.strokeStyle = '#fafafa';
      ctx.lineWidth = Math.max(2, Math.min(sw, sh) / 250);
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(cx, cy, cw, ch);
      ctx.restore();
    }
    return { width: sw, height: sh, scaledForMobile: clamped.scaledForMobile };
  } finally {
    releaseCanvas(base);
  }
}
