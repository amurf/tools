import type { NormalizedBox } from './bytes.ts';

/** Minimum interactive touch-target size in CSS pixels for overlay drag/resize/delete handles. */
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
  /** Optional extra hit-test padding in CSS pixels around this item's body. */
  readonly hitPadPx?: number;
}

export type OverlayHitTarget = 'move' | 'resize' | 'delete';

export interface OverlayHitResult {
  readonly id: string;
  readonly target: OverlayHitTarget;
}

function clampFinite(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function clampOverlayRect(rect: NormalizedBox, bounds: OverlayBoxBounds): NormalizedBox {
  const width = clampFinite(rect.width, bounds.minWidth, 1);
  const height = clampFinite(rect.height, bounds.minHeight, 1);
  const x = clampFinite(rect.x, 0, Math.max(0, 1 - width));
  const y = clampFinite(rect.y, 0, Math.max(0, 1 - height));
  return { x, y, width, height };
}

export function moveOverlayRect(
  start: NormalizedBox,
  deltaX: number,
  deltaY: number,
  bounds: OverlayBoxBounds,
): NormalizedBox {
  return clampOverlayRect(
    {
      x: start.x + deltaX,
      y: start.y + deltaY,
      width: start.width,
      height: start.height,
    },
    bounds,
  );
}

export function resizeOverlayRect(
  start: NormalizedBox,
  pointerX: number,
  pointerY: number,
  options: ResizeOverlayRectOptions,
): NormalizedBox {
  const maxWidth = Math.max(options.minWidth, 1 - start.x);
  const maxHeight = Math.max(options.minHeight, 1 - start.y);
  let nextWidth = clampFinite(pointerX - start.x, options.minWidth, maxWidth);
  let nextHeight = clampFinite(pointerY - start.y, options.minHeight, maxHeight);

  if (options.lockAspect && options.aspectRatio > 0 && options.pageAspectRatio > 0) {
    const safeAspect = Math.max(0.3, options.aspectRatio);
    const safePageAspect = Math.max(0.3, options.pageAspectRatio);
    nextHeight = (nextWidth * safePageAspect) / safeAspect;
    if (nextHeight > maxHeight) {
      nextHeight = maxHeight;
      nextWidth = (nextHeight * safeAspect) / safePageAspect;
    }
    if (nextHeight < options.minHeight) {
      nextHeight = options.minHeight;
      nextWidth = Math.min(maxWidth, (nextHeight * safeAspect) / safePageAspect);
    }
  }

  return clampOverlayRect(
    {
      x: start.x,
      y: start.y,
      width: nextWidth,
      height: nextHeight,
    },
    options,
  );
}

/**
 * Hit-tests a selected overlay's `>= 44×44 px` top-right delete and bottom-right resize handles
 * (disambiguating overlapping handle regions on short overlays by strictly closer Euclidean center),
 * then hit-tests overlay bodies in reverse paint order (topmost wins).
 */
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
  const handleRadius = (params.handleTouchSizePx ?? OVERLAY_HANDLE_TOUCH_SIZE_CSS_PX) / 2;

  if (selectedId) {
    const selected = items.find((item) => item.id === selectedId);
    if (selected) {
      const rightPx = (selected.rect.x + selected.rect.width) * vw;
      const topPx = selected.rect.y * vh;
      const bottomPx = (selected.rect.y + selected.rect.height) * vh;

      const hitDelete =
        Math.abs(px - rightPx) <= handleRadius && Math.abs(py - topPx) <= handleRadius;
      const hitResize =
        Math.abs(px - rightPx) <= handleRadius && Math.abs(py - bottomPx) <= handleRadius;

      if (hitDelete && hitResize) {
        const distDelete = Math.hypot(px - rightPx, py - topPx);
        const distResize = Math.hypot(px - rightPx, py - bottomPx);
        return {
          id: selected.id,
          target: distResize < distDelete ? 'resize' : 'delete',
        };
      }
      if (hitDelete) {
        return { id: selected.id, target: 'delete' };
      }
      if (hitResize) {
        return { id: selected.id, target: 'resize' };
      }
    }
  }

  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (!item) continue;
    const pad = item.hitPadPx ?? 0;
    const left = item.rect.x * vw - pad;
    const right = (item.rect.x + item.rect.width) * vw + pad;
    const top = item.rect.y * vh - pad;
    const bottom = (item.rect.y + item.rect.height) * vh + pad;

    if (px >= left && px <= right && py >= top && py <= bottom) {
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

/**
 * Draws the shared monochrome dashed selection box, top-right red delete (`×`) handle,
 * and bottom-right dark resize (`↘`) handle onto a 2D canvas (zero inline CSS positioning).
 */
export function drawOverlaySelectionHandles(
  ctx: OverlayCanvasContextLike,
  rectPx: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  scaleUi: number,
): void {
  const { x, y, width, height } = rectPx;
  ctx.save();
  ctx.strokeStyle = '#18181b';
  ctx.lineWidth = 1.75 * scaleUi;
  ctx.setLineDash([5 * scaleUi, 4 * scaleUi]);
  ctx.strokeRect(x, y, width, height);
  ctx.setLineDash([]);

  const handleR = 11 * scaleUi;

  // Top-right delete handle (×)
  const delX = x + width;
  const delY = y;
  ctx.beginPath();
  ctx.arc(delX, delY, handleR, 0, Math.PI * 2);
  ctx.fillStyle = '#dc2626';
  ctx.fill();
  ctx.lineWidth = 2 * scaleUi;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  const cross = 4 * scaleUi;
  ctx.beginPath();
  ctx.moveTo(delX - cross, delY - cross);
  ctx.lineTo(delX + cross, delY + cross);
  ctx.moveTo(delX + cross, delY - cross);
  ctx.lineTo(delX - cross, delY + cross);
  ctx.stroke();

  // Bottom-right resize handle (↘)
  const resX = x + width;
  const resY = y + height;
  ctx.beginPath();
  ctx.arc(resX, resY, handleR, 0, Math.PI * 2);
  ctx.fillStyle = '#18181b';
  ctx.fill();
  ctx.lineWidth = 2 * scaleUi;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  const arrow = 4 * scaleUi;
  ctx.beginPath();
  ctx.moveTo(resX - arrow, resY - arrow);
  ctx.lineTo(resX + arrow, resY + arrow);
  ctx.moveTo(resX + arrow, resY - arrow * 0.2);
  ctx.lineTo(resX + arrow, resY + arrow);
  ctx.lineTo(resX - arrow * 0.2, resY + arrow);
  ctx.stroke();

  ctx.restore();
}
