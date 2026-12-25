import {
  OVERLAY_HANDLE_TOUCH_SIZE_CSS_PX,
  clampOverlayRect,
  hitTestOverlayRects,
  moveOverlayRect,
  resizeOverlayRect,
  type NormalizedBox,
  type OverlayBoxBounds,
} from '@suite/core';
import type { SignatureInkColor } from '@suite/engine-pdf';

/** Minimum interactive touch-target size in CSS pixels for canvas drag/resize/delete handles. */
export const HANDLE_TOUCH_SIZE_CSS_PX = OVERLAY_HANDLE_TOUCH_SIZE_CSS_PX;

export const MIN_STAMP_WIDTH_NORM = 0.06;
export const MIN_STAMP_HEIGHT_NORM = 0.025;

const STAMP_BOUNDS: OverlayBoxBounds = {
  minWidth: MIN_STAMP_WIDTH_NORM,
  minHeight: MIN_STAMP_HEIGHT_NORM,
};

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
  return clampOverlayRect(rect, STAMP_BOUNDS);
}

export function moveStampRect(start: NormalizedBox, deltaX: number, deltaY: number): NormalizedBox {
  return moveOverlayRect(start, deltaX, deltaY, STAMP_BOUNDS);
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
  return resizeOverlayRect(start, pointerX, pointerY, {
    ...STAMP_BOUNDS,
    aspectRatio: options.aspectRatio,
    pageAspectRatio: options.pageAspectRatio,
    lockAspect: options.lockAspect !== false,
  });
}

export function hitTestPageStamps(
  pageStamps: readonly PlacedStamp[],
  selectedStampId: string | null,
  point: { readonly x: number; readonly y: number },
  viewport: ViewportSize,
): CanvasHitResult | null {
  const hit = hitTestOverlayRects({
    items: pageStamps,
    selectedId: selectedStampId,
    point,
    viewport,
  });
  return hit ? { stampId: hit.id, target: hit.target } : null;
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
