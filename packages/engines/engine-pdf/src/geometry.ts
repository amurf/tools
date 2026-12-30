import type { PDFPage } from '@cantoo/pdf-lib';
import type { NormalizedBox, QuarterTurnDegrees } from '@tools/core';

export interface PdfBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PdfPoint {
  readonly x: number;
  readonly y: number;
}

export interface PdfPageGeometry {
  /** Visible PDF page box (CropBox when defined, otherwise MediaBox) in unrotated PDF points. */
  readonly cropBox: PdfBox;
  /** Clockwise PDF page /Rotate angle in degrees (0, 90, 180, or 270). */
  readonly rotation: QuarterTurnDegrees;
}

export interface ViewportPixelPoint {
  readonly x: number;
  readonly y: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

export interface PdfStampPlacement {
  /** PDF user-space anchor for the visual bottom-left corner of the drawn box/baseline. */
  readonly anchor: PdfPoint;
  /** Width in PDF points along the visual horizontal axis. */
  readonly width: number;
  /** Height in PDF points along the visual vertical axis. */
  readonly height: number;
  /** Counter-clockwise degrees to pass to pdf-lib `degrees(...)` so the stamp renders upright. */
  readonly rotateDegrees: QuarterTurnDegrees;
  /** Axis-aligned bounding box in unrotated PDF user-space points. */
  readonly boundingBox: PdfBox;
}

/**
 * Normalizes any numeric angle in degrees to a canonical PDF clockwise quarter-turn rotation.
 */
export function normalizePdfRotation(angleDegrees: number): QuarterTurnDegrees {
  const normalized = (((Math.round(angleDegrees / 90) * 90) % 360) + 360) % 360;
  switch (normalized) {
    case 90:
      return 90;
    case 180:
      return 180;
    case 270:
      return 270;
    default:
      return 0;
  }
}

/**
 * Extracts effective CropBox (falling back to MediaBox) and normalized `/Rotate` from a pdf-lib page.
 */
export function getPageGeometryFromPdfLibPage(page: PDFPage): PdfPageGeometry {
  const crop = page.getCropBox();
  const box = crop.width > 0 && crop.height > 0 ? crop : page.getMediaBox();
  return {
    cropBox: {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    },
    rotation: normalizePdfRotation(page.getRotation().angle),
  };
}

/**
 * Returns the visible page width and height in PDF points after applying `/Rotate`.
 */
export function getVisualPageSize(geometry: PdfPageGeometry): {
  readonly width: number;
  readonly height: number;
} {
  const { cropBox, rotation } = geometry;
  if (rotation === 90 || rotation === 270) {
    return { width: cropBox.height, height: cropBox.width };
  }
  return { width: cropBox.width, height: cropBox.height };
}

/**
 * Maps a normalized visual viewport point (`0..1`, origin at visual top-left, +y downward)
 * into unrotated PDF user-space coordinates (origin at bottom-left, +y upward), honoring
 * both non-zero `CropBox` offsets and `/Rotate` (0°, 90°, 180°, 270°).
 */
export function normalizedVisualPointToPdf(geometry: PdfPageGeometry, point: PdfPoint): PdfPoint {
  const { x: x0, y: y0, width, height } = geometry.cropBox;
  const nx = point.x;
  const ny = point.y;

  if (geometry.rotation === 0) {
    return { x: x0 + nx * width, y: y0 + (1 - ny) * height };
  }
  if (geometry.rotation === 90) {
    return { x: x0 + ny * width, y: y0 + nx * height };
  }
  if (geometry.rotation === 180) {
    return { x: x0 + (1 - nx) * width, y: y0 + ny * height };
  }
  return { x: x0 + (1 - ny) * width, y: y0 + (1 - nx) * height };
}

/**
 * Maps viewport pixel coordinates (origin at visual top-left, +y downward) into PDF user space.
 */
export function viewportPixelPointToPdf(
  geometry: PdfPageGeometry,
  point: ViewportPixelPoint,
): PdfPoint {
  const safeW = Math.max(1e-6, point.viewportWidth);
  const safeH = Math.max(1e-6, point.viewportHeight);
  return normalizedVisualPointToPdf(geometry, {
    x: point.x / safeW,
    y: point.y / safeH,
  });
}

/**
 * Inverse of `normalizedVisualPointToPdf`: maps an unrotated PDF user-space point into
 * normalized visual coordinates (`0..1`, origin at visual top-left, +y downward).
 */
export function pdfPointToNormalizedVisual(geometry: PdfPageGeometry, point: PdfPoint): PdfPoint {
  const { x: x0, y: y0, width, height } = geometry.cropBox;
  const safeW = Math.max(1e-6, width);
  const safeH = Math.max(1e-6, height);
  const ux = (point.x - x0) / safeW;
  const uy = (point.y - y0) / safeH;

  if (geometry.rotation === 0) {
    return { x: ux, y: 1 - uy };
  }
  if (geometry.rotation === 90) {
    return { x: uy, y: ux };
  }
  if (geometry.rotation === 180) {
    return { x: 1 - ux, y: uy };
  }
  return { x: 1 - uy, y: 1 - ux };
}

/**
 * Converts a normalized visual rectangle (`0..1`, top-left origin) into exact `@cantoo/pdf-lib`
 * upright stamp placement (`anchor`, `width`, `height`, `rotateDegrees`) plus its axis-aligned
 * PDF user-space bounding box.
 */
export function normalizedVisualRectToPdfPlacement(
  geometry: PdfPageGeometry,
  rect: NormalizedBox,
): PdfStampPlacement {
  const visualSize = getVisualPageSize(geometry);
  const width = rect.width * visualSize.width;
  const height = rect.height * visualSize.height;

  // pdf-lib draws images and text with (x, y) anchored at the local bottom-left corner
  // and rotates counter-clockwise by `rotate`. Passing `degrees(geometry.rotation)` cancels
  // the viewer's clockwise `/Rotate`, keeping stamped ink/text visually upright.
  const anchor = normalizedVisualPointToPdf(geometry, {
    x: rect.x,
    y: rect.y + rect.height,
  });

  const corners = [
    normalizedVisualPointToPdf(geometry, { x: rect.x, y: rect.y }),
    normalizedVisualPointToPdf(geometry, { x: rect.x + rect.width, y: rect.y }),
    anchor,
    normalizedVisualPointToPdf(geometry, { x: rect.x + rect.width, y: rect.y + rect.height }),
  ];

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const corner of corners) {
    if (corner.x < minX) minX = corner.x;
    if (corner.x > maxX) maxX = corner.x;
    if (corner.y < minY) minY = corner.y;
    if (corner.y > maxY) maxY = corner.y;
  }

  return {
    anchor,
    width,
    height,
    rotateDegrees: geometry.rotation,
    boundingBox: {
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
    },
  };
}
