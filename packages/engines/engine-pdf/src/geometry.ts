import type { PDFPage } from '@cantoo/pdf-lib';
import type { NormalizedBox, QuarterTurnDegrees } from '@tools/core';

export type PdfPoint = { readonly x: number; readonly y: number };
export type PdfBox = PdfPoint & { readonly width: number; readonly height: number };
export type PdfPageGeometry = { readonly cropBox: PdfBox; readonly rotation: QuarterTurnDegrees };
export type ViewportPixelPoint = PdfPoint & {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
};
export type PdfStampPlacement = {
  readonly anchor: PdfPoint;
  readonly width: number;
  readonly height: number;
  readonly rotateDegrees: QuarterTurnDegrees;
  readonly boundingBox: PdfBox;
};

export function normalizePdfRotation(angleDegrees: number): QuarterTurnDegrees {
  const n = (((Math.round(angleDegrees / 90) * 90) % 360) + 360) % 360;
  return n === 90 || n === 180 || n === 270 ? n : 0;
}

export function getPageGeometryFromPdfLibPage(page: PDFPage): PdfPageGeometry {
  const crop = page.getCropBox();
  const { x, y, width, height } = crop.width > 0 && crop.height > 0 ? crop : page.getMediaBox();
  return {
    cropBox: { x, y, width, height },
    rotation: normalizePdfRotation(page.getRotation().angle),
  };
}

export const getVisualPageSize = ({
  cropBox: { width, height },
  rotation,
}: PdfPageGeometry): { readonly width: number; readonly height: number } =>
  rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };

export function normalizedVisualPointToPdf(
  { cropBox: { x: x0, y: y0, width: w, height: h }, rotation }: PdfPageGeometry,
  { x: nx, y: ny }: PdfPoint,
): PdfPoint {
  if (rotation === 0) return { x: x0 + nx * w, y: y0 + (1 - ny) * h };
  if (rotation === 90) return { x: x0 + ny * w, y: y0 + nx * h };
  if (rotation === 180) return { x: x0 + (1 - nx) * w, y: y0 + ny * h };
  return { x: x0 + (1 - ny) * w, y: y0 + (1 - nx) * h };
}

export const viewportPixelPointToPdf = (
  geometry: PdfPageGeometry,
  p: ViewportPixelPoint,
): PdfPoint =>
  normalizedVisualPointToPdf(geometry, {
    x: p.x / Math.max(1e-6, p.viewportWidth),
    y: p.y / Math.max(1e-6, p.viewportHeight),
  });

export function pdfPointToNormalizedVisual(
  { cropBox: { x: x0, y: y0, width, height }, rotation }: PdfPageGeometry,
  point: PdfPoint,
): PdfPoint {
  const [ux, uy] = [
    (point.x - x0) / Math.max(1e-6, width),
    (point.y - y0) / Math.max(1e-6, height),
  ];
  if (rotation === 0) return { x: ux, y: 1 - uy };
  if (rotation === 90) return { x: uy, y: ux };
  if (rotation === 180) return { x: 1 - ux, y: uy };
  return { x: 1 - uy, y: 1 - ux };
}

export function normalizedVisualRectToPdfPlacement(
  geometry: PdfPageGeometry,
  rect: NormalizedBox,
): PdfStampPlacement {
  const vis = getVisualPageSize(geometry);
  const toPdf = (x: number, y: number): PdfPoint => normalizedVisualPointToPdf(geometry, { x, y });
  // pdf-lib anchors at local bottom-left and rotates CCW; degrees(rotation) cancels CW /Rotate.
  const [x1, x2, y1, y2] = [rect.x, rect.x + rect.width, rect.y, rect.y + rect.height];
  const anchor = toPdf(x1, y2);
  const pts = [toPdf(x1, y1), toPdf(x2, y1), anchor, toPdf(x2, y2)];
  const [xs, ys] = [pts.map((p) => p.x), pts.map((p) => p.y)];
  const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
  return {
    anchor,
    width: rect.width * vis.width,
    height: rect.height * vis.height,
    rotateDegrees: geometry.rotation,
    boundingBox: {
      x: minX,
      y: minY,
      width: Math.max(...xs) - minX,
      height: Math.max(...ys) - minY,
    },
  };
}
