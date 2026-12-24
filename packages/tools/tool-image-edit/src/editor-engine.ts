import { MOBILE_EDIT_MAX_EDGE_PX } from '@suite/core';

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
  readonly x: number; // 0..1 in current transformed stage coordinates
  readonly y: number;
}

export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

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

export function hasAnyVisualEdits(state: EditorStateSnapshot): boolean {
  return (
    state.rotation !== 0 ||
    state.flipH ||
    state.flipV ||
    state.crop !== null ||
    state.operations.length > 0
  );
}

export function normalizeRectFromPoints(a: NormalizedPoint, b: NormalizedPoint): NormalizedRect {
  const x1 = Math.max(0, Math.min(1, Math.min(a.x, b.x)));
  const y1 = Math.max(0, Math.min(1, Math.min(a.y, b.y)));
  const x2 = Math.max(0, Math.min(1, Math.max(a.x, b.x)));
  const y2 = Math.max(0, Math.min(1, Math.max(a.y, b.y)));
  return {
    x: x1,
    y: y1,
    width: x2 - x1,
    height: y2 - y1,
  };
}

export function rotateClockwise(rotation: 0 | 90 | 180 | 270): 0 | 90 | 180 | 270 {
  if (rotation === 0) return 90;
  if (rotation === 90) return 180;
  if (rotation === 180) return 270;
  return 0;
}

function rotatePoint90(pt: NormalizedPoint): NormalizedPoint {
  return { x: 1 - pt.y, y: pt.x };
}

function rotateRect90(rect: NormalizedRect): NormalizedRect {
  return {
    x: Math.max(0, 1 - (rect.y + rect.height)),
    y: rect.x,
    width: rect.height,
    height: rect.width,
  };
}

export function remapOperationsForRotate90(
  operations: readonly CanvasOperation[],
): CanvasOperation[] {
  return operations.map((op): CanvasOperation => {
    if ('from' in op) {
      return { ...op, from: rotatePoint90(op.from), to: rotatePoint90(op.to) };
    }
    if ('at' in op) {
      return { ...op, at: rotatePoint90(op.at) };
    }
    return { ...op, rect: rotateRect90(op.rect) };
  });
}

export function remapOperationsForFlipH(operations: readonly CanvasOperation[]): CanvasOperation[] {
  return operations.map((op): CanvasOperation => {
    if ('from' in op) {
      return {
        ...op,
        from: { x: 1 - op.from.x, y: op.from.y },
        to: { x: 1 - op.to.x, y: op.to.y },
      };
    }
    if ('at' in op) {
      return { ...op, at: { x: 1 - op.at.x, y: op.at.y } };
    }
    return { ...op, rect: { ...op.rect, x: Math.max(0, 1 - (op.rect.x + op.rect.width)) } };
  });
}

export function remapOperationsForFlipV(operations: readonly CanvasOperation[]): CanvasOperation[] {
  return operations.map((op): CanvasOperation => {
    if ('from' in op) {
      return {
        ...op,
        from: { x: op.from.x, y: 1 - op.from.y },
        to: { x: op.to.x, y: 1 - op.to.y },
      };
    }
    if ('at' in op) {
      return { ...op, at: { x: op.at.x, y: 1 - op.at.y } };
    }
    return { ...op, rect: { ...op.rect, y: Math.max(0, 1 - (op.rect.y + op.rect.height)) } };
  });
}

export function remapOperationsForCrop(
  operations: readonly CanvasOperation[],
  crop: NormalizedRect,
): CanvasOperation[] {
  if (crop.width <= 0 || crop.height <= 0) return [...operations];
  const mapPoint = (pt: NormalizedPoint): NormalizedPoint => ({
    x: (pt.x - crop.x) / crop.width,
    y: (pt.y - crop.y) / crop.height,
  });

  const remapped: CanvasOperation[] = [];
  for (const op of operations) {
    switch (op.kind) {
      case 'redact-box':
      case 'redact-blur':
      case 'redact-pixelate':
      case 'rect':
      case 'ellipse': {
        const x1 = Math.max(crop.x, op.rect.x);
        const y1 = Math.max(crop.y, op.rect.y);
        const x2 = Math.min(crop.x + crop.width, op.rect.x + op.rect.width);
        const y2 = Math.min(crop.y + crop.height, op.rect.y + op.rect.height);
        if (x2 > x1 && y2 > y1) {
          remapped.push({
            ...op,
            rect: {
              x: (x1 - crop.x) / crop.width,
              y: (y1 - crop.y) / crop.height,
              width: (x2 - x1) / crop.width,
              height: (y2 - y1) / crop.height,
            },
          });
        }
        break;
      }
      case 'arrow':
      case 'line': {
        remapped.push({ ...op, from: mapPoint(op.from), to: mapPoint(op.to) });
        break;
      }
      case 'text': {
        const mapped = mapPoint(op.at);
        if (mapped.x >= 0 && mapped.x <= 1 && mapped.y >= 0 && mapped.y <= 1) {
          remapped.push({ ...op, at: mapped });
        }
        break;
      }
    }
  }
  return remapped;
}

export function computeWorkingCanvasSize(
  naturalWidth: number,
  naturalHeight: number,
  isMobile: boolean,
): { readonly width: number; readonly height: number; readonly scaledForMobile: boolean } {
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: 0, height: 0, scaledForMobile: false };
  }
  const maxEdge = Math.max(naturalWidth, naturalHeight);
  if (isMobile && maxEdge > MOBILE_EDIT_MAX_EDGE_PX) {
    const scale = MOBILE_EDIT_MAX_EDGE_PX / maxEdge;
    return {
      width: Math.max(1, Math.round(naturalWidth * scale)),
      height: Math.max(1, Math.round(naturalHeight * scale)),
      scaledForMobile: true,
    };
  }
  return { width: naturalWidth, height: naturalHeight, scaledForMobile: false };
}

export interface HistoryStack<T> {
  readonly present: T;
  readonly past: readonly T[];
  readonly future: readonly T[];
}

export function createHistory<T>(initial: T): HistoryStack<T> {
  return { present: initial, past: [], future: [] };
}

export function pushHistory<T>(stack: HistoryStack<T>, next: T): HistoryStack<T> {
  return {
    present: next,
    past: [...stack.past.slice(-39), stack.present],
    future: [],
  };
}

export function undoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.past.length === 0) return stack;
  const previous = stack.past[stack.past.length - 1];
  if (previous === undefined) return stack;
  return {
    present: previous,
    past: stack.past.slice(0, -1),
    future: [stack.present, ...stack.future],
  };
}

export function redoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.future.length === 0) return stack;
  const next = stack.future[0];
  if (next === undefined) return stack;
  return {
    present: next,
    past: [...stack.past, stack.present],
    future: stack.future.slice(1),
  };
}

function applyPixelateRegion(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  blockSize: number,
): void {
  const rx = Math.max(0, Math.floor(x));
  const ry = Math.max(0, Math.floor(y));
  const rw = Math.max(1, Math.min(ctx.canvas.width - rx, Math.ceil(w)));
  const rh = Math.max(1, Math.min(ctx.canvas.height - ry, Math.ceil(h)));
  if (rw <= 0 || rh <= 0) return;

  const imgData = ctx.getImageData(rx, ry, rw, rh);
  const data = imgData.data;
  const step = Math.max(4, Math.round(blockSize));

  for (let by = 0; by < rh; by += step) {
    for (let bx = 0; bx < rw; bx += step) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      const yMax = Math.min(rh, by + step);
      const xMax = Math.min(rw, bx + step);
      for (let py = by; py < yMax; py++) {
        for (let px = bx; px < xMax; px++) {
          const idx = (py * rw + px) * 4;
          r += data[idx] ?? 0;
          g += data[idx + 1] ?? 0;
          b += data[idx + 2] ?? 0;
          a += data[idx + 3] ?? 255;
          count += 1;
        }
      }
      const avgR = Math.round(r / count);
      const avgG = Math.round(g / count);
      const avgB = Math.round(b / count);
      const avgA = Math.round(a / count);
      for (let py = by; py < yMax; py++) {
        for (let px = bx; px < xMax; px++) {
          const idx = (py * rw + px) * 4;
          data[idx] = avgR;
          data[idx + 1] = avgG;
          data[idx + 2] = avgB;
          data[idx + 3] = avgA;
        }
      }
    }
  }
  ctx.putImageData(imgData, rx, ry);
}

function applyBoxBlurRegion(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  // Deterministic 2-pass pixel average blur (works identically across Chrome, Firefox, and Safari/WebKit)
  const rx = Math.max(0, Math.floor(x));
  const ry = Math.max(0, Math.floor(y));
  const rw = Math.max(1, Math.min(ctx.canvas.width - rx, Math.ceil(w)));
  const rh = Math.max(1, Math.min(ctx.canvas.height - ry, Math.ceil(h)));
  if (rw <= 0 || rh <= 0) return;

  const temp = document.createElement('canvas');
  const scale = Math.max(0.06, Math.min(0.22, 1 / Math.max(4, radius)));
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
    temp.width = 0;
    temp.height = 0;
  }
}

function drawOperation(
  ctx: CanvasRenderingContext2D,
  op: CanvasOperation,
  width: number,
  height: number,
): void {
  const unitScale = Math.max(1, Math.min(width, height) / 600);

  switch (op.kind) {
    case 'redact-box': {
      ctx.fillStyle = '#000000';
      ctx.fillRect(
        op.rect.x * width,
        op.rect.y * height,
        op.rect.width * width,
        op.rect.height * height,
      );
      break;
    }
    case 'redact-pixelate': {
      applyPixelateRegion(
        ctx,
        op.rect.x * width,
        op.rect.y * height,
        op.rect.width * width,
        op.rect.height * height,
        Math.max(8, 12 * unitScale),
      );
      break;
    }
    case 'redact-blur': {
      applyBoxBlurRegion(
        ctx,
        op.rect.x * width,
        op.rect.y * height,
        op.rect.width * width,
        op.rect.height * height,
        Math.max(8, 10 * unitScale),
      );
      break;
    }
    case 'rect': {
      ctx.strokeStyle = op.color;
      ctx.lineWidth = op.thickness * unitScale;
      ctx.strokeRect(
        op.rect.x * width,
        op.rect.y * height,
        op.rect.width * width,
        op.rect.height * height,
      );
      break;
    }
    case 'ellipse': {
      const cx = (op.rect.x + op.rect.width / 2) * width;
      const cy = (op.rect.y + op.rect.height / 2) * height;
      const rx = Math.max(1, (op.rect.width * width) / 2);
      const ry = Math.max(1, (op.rect.height * height) / 2);
      ctx.strokeStyle = op.color;
      ctx.lineWidth = op.thickness * unitScale;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'line': {
      ctx.strokeStyle = op.color;
      ctx.lineWidth = op.thickness * unitScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(op.from.x * width, op.from.y * height);
      ctx.lineTo(op.to.x * width, op.to.y * height);
      ctx.stroke();
      break;
    }
    case 'arrow': {
      const x1 = op.from.x * width;
      const y1 = op.from.y * height;
      const x2 = op.to.x * width;
      const y2 = op.to.y * height;
      const lw = op.thickness * unitScale;
      const headLen = Math.max(12, lw * 4);
      const angle = Math.atan2(y2 - y1, x2 - x1);

      ctx.strokeStyle = op.color;
      ctx.fillStyle = op.color;
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle - Math.PI / 6),
        y2 - headLen * Math.sin(angle - Math.PI / 6),
      );
      ctx.lineTo(
        x2 - headLen * Math.cos(angle + Math.PI / 6),
        y2 - headLen * Math.sin(angle + Math.PI / 6),
      );
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'text': {
      const fontSize = Math.max(14, Math.round((12 + op.thickness * 3) * unitScale));
      ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillStyle = op.color;
      ctx.fillText(op.text, op.at.x * width, op.at.y * height);
      break;
    }
  }
}

/**
 * Renders the full edited image (transform + crop + redactions/markup + optional live preview)
 * onto the provided canvas, clamping dimensions when `isMobile` is true.
 */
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
    canvas.width = 0;
    canvas.height = 0;
    return clamped;
  }

  const rotated90 = state.rotation === 90 || state.rotation === 270;
  const fullW = rotated90 ? clamped.height : clamped.width;
  const fullH = rotated90 ? clamped.width : clamped.height;

  // Step 1: draw rotated & flipped base onto temporary buffer
  const base = document.createElement('canvas');
  base.width = fullW;
  base.height = fullH;
  try {
    const bctx = base.getContext('2d');
    if (!bctx) return clamped;

    bctx.save();
    bctx.translate(fullW / 2, fullH / 2);
    bctx.rotate((state.rotation * Math.PI) / 180);
    bctx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
    bctx.drawImage(
      sourceImage,
      -clamped.width / 2,
      -clamped.height / 2,
      clamped.width,
      clamped.height,
    );
    bctx.restore();

    // Step 2: apply crop rectangle if set
    const crop = state.crop;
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

    // Step 3: apply committed operations + optional live drag preview
    for (const op of state.operations) {
      drawOperation(ctx, op, sw, sh);
    }
    if (options.draftOp) {
      drawOperation(ctx, options.draftOp, sw, sh);
    }

    // Step 4: draw crop selection overlay if actively cropping
    if (
      options.draftCropRect &&
      options.draftCropRect.width > 0.01 &&
      options.draftCropRect.height > 0.01
    ) {
      const cx = options.draftCropRect.x * sw;
      const cy = options.draftCropRect.y * sh;
      const cw = options.draftCropRect.width * sw;
      const ch = options.draftCropRect.height * sh;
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
    base.width = 0;
    base.height = 0;
  }
}
