import type { NormalizedBox } from './bytes.ts';

export const OVERLAY_HANDLE_TOUCH_SIZE_CSS_PX = 44;

export interface OverlayViewportSize {
  readonly width: number;
  readonly height: number;
}
export interface OverlayPoint {
  readonly x: number;
  readonly y: number;
}
export interface OverlayBoxBounds {
  readonly minWidth: number;
  readonly minHeight: number;
}
export interface ResizeOverlayRectOptions extends OverlayBoxBounds {
  readonly aspectRatio: number;
  readonly pageAspectRatio: number;
  readonly lockAspect: boolean;
}
export interface OverlayRectItem {
  readonly id: string;
  readonly rect: NormalizedBox;
  readonly hitPadPx?: number;
}
export type OverlayHitTarget = 'move' | 'resize' | 'delete';
export interface OverlayHitResult {
  readonly id: string;
  readonly target: OverlayHitTarget;
}

const clampFinite = (v: number, min: number, max: number): number =>
  Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : min;

export function clampOverlayRect(rect: NormalizedBox, bounds: OverlayBoxBounds): NormalizedBox {
  const width = clampFinite(rect.width, bounds.minWidth, 1);
  const height = clampFinite(rect.height, bounds.minHeight, 1);
  return {
    x: clampFinite(rect.x, 0, Math.max(0, 1 - width)),
    y: clampFinite(rect.y, 0, Math.max(0, 1 - height)),
    width,
    height,
  };
}

export function moveOverlayRect(
  start: NormalizedBox,
  deltaX: number,
  deltaY: number,
  bounds: OverlayBoxBounds,
): NormalizedBox {
  return clampOverlayRect({ ...start, x: start.x + deltaX, y: start.y + deltaY }, bounds);
}

export function resizeOverlayRect(
  start: NormalizedBox,
  pointerX: number,
  pointerY: number,
  options: ResizeOverlayRectOptions,
): NormalizedBox {
  const maxWidth = Math.max(options.minWidth, 1 - start.x);
  const maxHeight = Math.max(options.minHeight, 1 - start.y);
  let width = clampFinite(pointerX - start.x, options.minWidth, maxWidth);
  let height = clampFinite(pointerY - start.y, options.minHeight, maxHeight);

  if (options.lockAspect && options.aspectRatio > 0 && options.pageAspectRatio > 0) {
    const safeAspect = Math.max(0.3, options.aspectRatio);
    const safePage = Math.max(0.3, options.pageAspectRatio);
    height = (width * safePage) / safeAspect;
    if (height > maxHeight) {
      height = maxHeight;
      width = (height * safeAspect) / safePage;
    }
    if (height < options.minHeight) {
      height = options.minHeight;
      width = Math.min(maxWidth, (height * safeAspect) / safePage);
    }
  }
  return clampOverlayRect({ x: start.x, y: start.y, width, height }, options);
}

export function hitTestOverlayRects(params: {
  readonly items: readonly OverlayRectItem[];
  readonly selectedId: string | null;
  readonly point: OverlayPoint;
  readonly viewport: OverlayViewportSize;
  readonly handleTouchSizePx?: number;
}): OverlayHitResult | null {
  const { items, selectedId, point, viewport } = params;
  const vw = Math.max(1, viewport.width);
  const vh = Math.max(1, viewport.height);
  const px = point.x * vw;
  const py = point.y * vh;
  const r = (params.handleTouchSizePx ?? OVERLAY_HANDLE_TOUCH_SIZE_CSS_PX) / 2;

  const selected = selectedId ? items.find((item) => item.id === selectedId) : undefined;
  if (selected) {
    const rightPx = (selected.rect.x + selected.rect.width) * vw;
    const topPx = selected.rect.y * vh;
    const bottomPx = (selected.rect.y + selected.rect.height) * vh;
    const inX = Math.abs(px - rightPx) <= r;
    const hitDelete = inX && Math.abs(py - topPx) <= r;
    const hitResize = inX && Math.abs(py - bottomPx) <= r;
    if (hitDelete && hitResize) {
      return {
        id: selected.id,
        target:
          Math.hypot(px - rightPx, py - bottomPx) < Math.hypot(px - rightPx, py - topPx)
            ? 'resize'
            : 'delete',
      };
    }
    if (hitDelete) return { id: selected.id, target: 'delete' };
    if (hitResize) return { id: selected.id, target: 'resize' };
  }

  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (!item) continue;
    const pad = item.hitPadPx ?? 0;
    if (
      px >= item.rect.x * vw - pad &&
      px <= (item.rect.x + item.rect.width) * vw + pad &&
      py >= item.rect.y * vh - pad &&
      py <= (item.rect.y + item.rect.height) * vh + pad
    ) {
      return { id: item.id, target: 'move' };
    }
  }
  return null;
}

export interface OverlayCanvasContextLike {
  strokeStyle: string | CanvasGradient | CanvasPattern;
  fillStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  save(): void;
  restore(): void;
  setLineDash(segments: number[]): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  fill(): void;
  stroke(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
}

export function drawOverlaySelectionHandles(
  ctx: OverlayCanvasContextLike,
  rectPx: NormalizedBox,
  scaleUi: number,
): void {
  const { x, y, width, height } = rectPx;
  const r = 11 * scaleUi;
  const g = 4 * scaleUi;
  const drawHandle = (hx: number, hy: number, fill: string, drawGlyph: () => void): void => {
    ctx.beginPath();
    ctx.arc(hx, hy, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 2 * scaleUi;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.beginPath();
    drawGlyph();
    ctx.stroke();
  };

  ctx.save();
  ctx.strokeStyle = '#18181b';
  ctx.lineWidth = 1.75 * scaleUi;
  ctx.setLineDash([5 * scaleUi, 4 * scaleUi]);
  ctx.strokeRect(x, y, width, height);
  ctx.setLineDash([]);

  drawHandle(x + width, y, '#dc2626', () => {
    ctx.moveTo(x + width - g, y - g);
    ctx.lineTo(x + width + g, y + g);
    ctx.moveTo(x + width + g, y - g);
    ctx.lineTo(x + width - g, y + g);
  });
  drawHandle(x + width, y + height, '#18181b', () => {
    ctx.moveTo(x + width - g, y + height - g);
    ctx.lineTo(x + width + g, y + height + g);
    ctx.moveTo(x + width + g, y + height - g * 0.2);
    ctx.lineTo(x + width + g, y + height + g);
    ctx.lineTo(x + width - g * 0.2, y + height + g);
  });
  ctx.restore();
}
