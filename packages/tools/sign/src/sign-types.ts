import {
  clampNumber,
  clampOverlayRect,
  type NormalizedBox,
  type OverlayBoxBounds,
} from '@tools/core';
import type { SignatureInkColor } from '@tools/engine-pdf';

export const MIN_STAMP_WIDTH_NORM = 0.06;
export const MIN_STAMP_HEIGHT_NORM = 0.025;
export const STAMP_OVERLAY_BOUNDS: OverlayBoxBounds = {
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

export const clampStampRect = (rect: NormalizedBox): NormalizedBox =>
  clampOverlayRect(rect, STAMP_OVERLAY_BOUNDS);

export function createCenteredStampRect(
  aspectRatio: number,
  pageAspectRatio: number,
  staggerIndex: number,
  targetWidthNorm = 0.28,
): NormalizedBox {
  const width = clampNumber(targetWidthNorm, MIN_STAMP_WIDTH_NORM, 0.45);
  const height = clampNumber(
    (width * clampNumber(pageAspectRatio, 0.3, 3)) / clampNumber(aspectRatio, 0.4, 10),
    MIN_STAMP_HEIGHT_NORM,
    0.24,
  );
  const offset = (staggerIndex % 5) * 0.03;
  return clampStampRect({ x: 0.34 + offset, y: 0.62 - offset, width, height });
}

export function buildSignedFilename(originalName: string): string {
  const stem = originalName
    .trim()
    .replace(/\.pdf$/i, '')
    .trim();
  return `${stem.length > 0 ? stem : 'document'}-signed.pdf`;
}
