import type { NormalizedBox } from '@suite/core';
import type { SignatureInkColor } from '@suite/engine-pdf';

/** Minimum interactive touch-target size in CSS pixels for canvas drag/resize/delete handles. */
export const HANDLE_TOUCH_SIZE_CSS_PX = 44;

export const MIN_STAMP_WIDTH_NORM = 0.06;
export const MIN_STAMP_HEIGHT_NORM = 0.025;

export interface SessionImageStampAsset {
  readonly id: string;
  readonly kind: 'image';
  readonly label: string;
  readonly source: 'draw' | 'type' | 'upload';
  readonly bytes: Uint8Array;
  readonly mime: 'image/png';
  readonly previewUrl: string;
  readonly aspectRatio: number;
}

export interface SessionTextStampAsset {
  readonly id: string;
  readonly kind: 'text';
  readonly label: string;
  readonly text: string;
  readonly inkColor: SignatureInkColor;
  readonly aspectRatio: number;
}

export type SessionStampAsset = SessionImageStampAsset | SessionTextStampAsset;

export interface PlacedStamp {
  readonly id: string;
  readonly assetId: string;
  readonly kind: 'image' | 'text';
  readonly label: string;
  readonly pageIndex: number;
  readonly rect: NormalizedBox;
  readonly aspectRatio: number;
  readonly text?: string;
  readonly inkColor?: SignatureInkColor;
}

export interface CanvasHitResult {
  readonly stampId: string;
  readonly target: 'move' | 'resize' | 'delete';
}

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

export function clampStampRect(rect: NormalizedBox): NormalizedBox {
  const width = Math.max(MIN_STAMP_WIDTH_NORM, Math.min(1, rect.width));
  const height = Math.max(MIN_STAMP_HEIGHT_NORM, Math.min(1, rect.height));
  const x = Math.max(0, Math.min(1 - width, rect.x));
  const y = Math.max(0, Math.min(1 - height, rect.y));
  return { x, y, width, height };
}

export function moveStampRect(start: NormalizedBox, deltaX: number, deltaY: number): NormalizedBox {
  return clampStampRect({
    x: start.x + deltaX,
    y: start.y + deltaY,
    width: start.width,
    height: start.height,
  });
}

export function applyStampResize(
  start: NormalizedBox,
  pointerX: number,
  pointerY: number,
  options: {
    readonly aspectRatio: number;
    readonly pageAspectRatio: number;
    readonly lockAspect?: boolean;
  },
): NormalizedBox {
  const maxWidth = Math.max(MIN_STAMP_WIDTH_NORM, 1 - start.x);
  const maxHeight = Math.max(MIN_STAMP_HEIGHT_NORM, 1 - start.y);

  let nextWidth = Math.max(MIN_STAMP_WIDTH_NORM, Math.min(maxWidth, pointerX - start.x));
  let nextHeight = Math.max(MIN_STAMP_HEIGHT_NORM, Math.min(maxHeight, pointerY - start.y));

  if (options.lockAspect !== false && options.aspectRatio > 0 && options.pageAspectRatio > 0) {
    // Visual ratio: (w * pageW) / (h * pageH) = aspectRatio => h = (w * pageAspectRatio) / aspectRatio
    nextHeight = (nextWidth * options.pageAspectRatio) / options.aspectRatio;
    if (nextHeight > maxHeight) {
      nextHeight = maxHeight;
      nextWidth = (nextHeight * options.aspectRatio) / options.pageAspectRatio;
    }
    if (nextHeight < MIN_STAMP_HEIGHT_NORM) {
      nextHeight = MIN_STAMP_HEIGHT_NORM;
      nextWidth = Math.min(maxWidth, (nextHeight * options.aspectRatio) / options.pageAspectRatio);
    }
  }

  return clampStampRect({
    x: start.x,
    y: start.y,
    width: nextWidth,
    height: nextHeight,
  });
}

export function hitTestPageStamps(
  pageStamps: readonly PlacedStamp[],
  selectedStampId: string | null,
  point: { readonly x: number; readonly y: number },
  viewport: ViewportSize,
): CanvasHitResult | null {
  const halfHandleX = HANDLE_TOUCH_SIZE_CSS_PX / 2 / Math.max(1, viewport.width);
  const halfHandleY = HANDLE_TOUCH_SIZE_CSS_PX / 2 / Math.max(1, viewport.height);

  // Check selected stamp's >= 44x44px handles first (delete top-right, resize bottom-right).
  // When both handle hit areas overlap on short stamps, pick whichever center is strictly closer.
  if (selectedStampId) {
    const selected = pageStamps.find((stamp) => stamp.id === selectedStampId);
    if (selected) {
      const { x, y, width, height } = selected.rect;
      const deleteCx = x + width;
      const deleteCy = y;
      const resizeCx = x + width;
      const resizeCy = y + height;

      const hitDelete =
        Math.abs(point.x - deleteCx) <= halfHandleX && Math.abs(point.y - deleteCy) <= halfHandleY;
      const hitResize =
        Math.abs(point.x - resizeCx) <= halfHandleX && Math.abs(point.y - resizeCy) <= halfHandleY;

      if (hitDelete && hitResize) {
        const distDelete = Math.hypot(
          (point.x - deleteCx) * viewport.width,
          (point.y - deleteCy) * viewport.height,
        );
        const distResize = Math.hypot(
          (point.x - resizeCx) * viewport.width,
          (point.y - resizeCy) * viewport.height,
        );
        return {
          stampId: selected.id,
          target: distResize < distDelete ? 'resize' : 'delete',
        };
      }
      if (hitDelete) {
        return { stampId: selected.id, target: 'delete' };
      }
      if (hitResize) {
        return { stampId: selected.id, target: 'resize' };
      }
    }
  }

  // Hit-test stamp bodies from topmost to bottommost
  for (let i = pageStamps.length - 1; i >= 0; i--) {
    const stamp = pageStamps[i];
    if (!stamp) continue;
    const { x, y, width, height } = stamp.rect;
    if (point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height) {
      return { stampId: stamp.id, target: 'move' };
    }
  }

  return null;
}

export function createCenteredStampRect(
  aspectRatio: number,
  pageAspectRatio: number,
  staggerIndex: number,
  targetWidthNorm = 0.28,
): NormalizedBox {
  const safeAspect = Math.max(0.4, Math.min(10, aspectRatio));
  const safePageAspect = Math.max(0.3, Math.min(3, pageAspectRatio));
  const width = Math.max(MIN_STAMP_WIDTH_NORM, Math.min(0.45, targetWidthNorm));
  const rawHeight = (width * safePageAspect) / safeAspect;
  const height = Math.max(MIN_STAMP_HEIGHT_NORM, Math.min(0.24, rawHeight));
  const offset = (staggerIndex % 5) * 0.03;
  return clampStampRect({
    x: 0.34 + offset,
    y: 0.62 - offset,
    width,
    height,
  });
}

export function buildSignedFilename(originalName: string): string {
  const trimmed = originalName.trim();
  if (trimmed.length === 0) {
    return 'document-signed.pdf';
  }
  const stem = trimmed.replace(/\.pdf$/i, '').trim() || 'document';
  return `${stem}-signed.pdf`;
}
