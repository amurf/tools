import { degrees, PDFDocument } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vite-plus/test';
import {
  getPageGeometryFromPdfLibPage,
  getVisualPageSize,
  normalizedVisualPointToPdf,
  normalizedVisualRectToPdfPlacement,
  normalizePdfRotation,
  pdfPointToNormalizedVisual,
  viewportPixelPointToPdf,
  type PdfPageGeometry,
} from './geometry.ts';

const SAMPLE_CROP_BOX = { x: 50, y: 80, width: 400, height: 600 } as const;

function extractNumberPair(raw: unknown): readonly [number, number] {
  if (Array.isArray(raw) && typeof raw[0] === 'number' && typeof raw[1] === 'number') {
    return [raw[0], raw[1]];
  }
  throw new Error('Expected [number, number] coordinate pair from pdfjs viewport');
}

describe('engine-pdf geometry (CropBox + /Rotate coordinate inversion)', () => {
  it('normalizes arbitrary angles to quarter-turn PDF rotations', () => {
    expect(normalizePdfRotation(0)).toBe(0);
    expect(normalizePdfRotation(90)).toBe(90);
    expect(normalizePdfRotation(180)).toBe(180);
    expect(normalizePdfRotation(270)).toBe(270);
    expect(normalizePdfRotation(360)).toBe(0);
    expect(normalizePdfRotation(-90)).toBe(270);
    expect(normalizePdfRotation(450)).toBe(90);
  });

  it('matches pdfjs-dist PageViewport.convertToPdfPoint across 0°, 90°, 180°, and 270° with non-zero CropBox', async () => {
    const rotations = [0, 90, 180, 270] as const;
    const sampleVisualPoints = [
      { nx: 0, ny: 0 }, // visual top-left
      { nx: 1, ny: 0 }, // visual top-right
      { nx: 0, ny: 1 }, // visual bottom-left
      { nx: 1, ny: 1 }, // visual bottom-right
      { nx: 0.25, ny: 0.35 }, // asymmetric interior point
      { nx: 0.8, ny: 0.15 },
    ];

    const pdfDoc = await PDFDocument.create();
    for (const rot of rotations) {
      // MediaBox larger than CropBox to ensure CropBox offset is respected
      const page = pdfDoc.addPage([600, 800]);
      page.setCropBox(
        SAMPLE_CROP_BOX.x,
        SAMPLE_CROP_BOX.y,
        SAMPLE_CROP_BOX.width,
        SAMPLE_CROP_BOX.height,
      );
      page.setRotation(degrees(rot));
    }
    const bytes = await pdfDoc.save();

    // Independent source of truth: pdfjs-dist PageViewport
    const loadingTask = getDocument({ data: bytes });
    const pdfJsDoc = await loadingTask.promise;

    try {
      for (let i = 0; i < rotations.length; i++) {
        const rot = rotations[i] ?? 0;
        const pdfLibPage = pdfDoc.getPage(i);
        const geom = getPageGeometryFromPdfLibPage(pdfLibPage);
        expect(geom).toEqual({
          cropBox: SAMPLE_CROP_BOX,
          rotation: rot,
        });

        const pdfJsPage = await pdfJsDoc.getPage(i + 1);
        const vp = pdfJsPage.getViewport({ scale: 1 });
        const visualSize = getVisualPageSize(geom);
        expect(visualSize.width).toBeCloseTo(vp.width, 4);
        expect(visualSize.height).toBeCloseTo(vp.height, 4);

        for (const { nx, ny } of sampleVisualPoints) {
          const vx = nx * vp.width;
          const vy = ny * vp.height;
          const [expectedX, expectedY] = extractNumberPair(vp.convertToPdfPoint(vx, vy));

          const fromNorm = normalizedVisualPointToPdf(geom, { x: nx, y: ny });
          expect(fromNorm.x).toBeCloseTo(expectedX, 4);
          expect(fromNorm.y).toBeCloseTo(expectedY, 4);

          const fromPx = viewportPixelPointToPdf(geom, {
            x: vx,
            y: vy,
            viewportWidth: vp.width,
            viewportHeight: vp.height,
          });
          expect(fromPx.x).toBeCloseTo(expectedX, 4);
          expect(fromPx.y).toBeCloseTo(expectedY, 4);

          const roundTrip = pdfPointToNormalizedVisual(geom, fromNorm);
          expect(roundTrip.x).toBeCloseTo(nx, 6);
          expect(roundTrip.y).toBeCloseTo(ny, 6);
        }
      }
    } finally {
      await loadingTask.destroy();
    }
  });

  it('computes upright pdf-lib stamp placement whose 4 corners match the target visual rectangle for all 4 rotations', () => {
    const rotations = [0, 90, 180, 270] as const;
    const visualRect = { x: 0.2, y: 0.15, width: 0.35, height: 0.2 };

    for (const rotation of rotations) {
      const geom: PdfPageGeometry = { cropBox: SAMPLE_CROP_BOX, rotation };
      const placement = normalizedVisualRectToPdfPlacement(geom, visualRect);
      expect(placement.rotateDegrees).toBe(rotation);

      // Reconstruct the 4 PDF corners drawn by pdf-lib when rotating CCW by placement.rotateDegrees around placement.anchor
      const rad = (placement.rotateDegrees * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const transformLocal = (lx: number, ly: number) => ({
        x: placement.anchor.x + lx * cos - ly * sin,
        y: placement.anchor.y + lx * sin + ly * cos,
      });

      const localBL = pdfPointToNormalizedVisual(geom, transformLocal(0, 0));
      const localBR = pdfPointToNormalizedVisual(geom, transformLocal(placement.width, 0));
      const localTL = pdfPointToNormalizedVisual(geom, transformLocal(0, placement.height));
      const localTR = pdfPointToNormalizedVisual(
        geom,
        transformLocal(placement.width, placement.height),
      );

      // Visual bottom-left, bottom-right, top-left, top-right
      expect(localBL.x).toBeCloseTo(visualRect.x, 5);
      expect(localBL.y).toBeCloseTo(visualRect.y + visualRect.height, 5);

      expect(localBR.x).toBeCloseTo(visualRect.x + visualRect.width, 5);
      expect(localBR.y).toBeCloseTo(visualRect.y + visualRect.height, 5);

      expect(localTL.x).toBeCloseTo(visualRect.x, 5);
      expect(localTL.y).toBeCloseTo(visualRect.y, 5);

      expect(localTR.x).toBeCloseTo(visualRect.x + visualRect.width, 5);
      expect(localTR.y).toBeCloseTo(visualRect.y, 5);

      // Axis-aligned PDF boundingBox encloses all 4 corners
      const pdfCorners = [
        transformLocal(0, 0),
        transformLocal(placement.width, 0),
        transformLocal(0, placement.height),
        transformLocal(placement.width, placement.height),
      ];
      const minX = Math.min(...pdfCorners.map((p) => p.x));
      const maxX = Math.max(...pdfCorners.map((p) => p.x));
      const minY = Math.min(...pdfCorners.map((p) => p.y));
      const maxY = Math.max(...pdfCorners.map((p) => p.y));
      expect(placement.boundingBox.x).toBeCloseTo(minX, 5);
      expect(placement.boundingBox.y).toBeCloseTo(minY, 5);
      expect(placement.boundingBox.width).toBeCloseTo(maxX - minX, 5);
      expect(placement.boundingBox.height).toBeCloseTo(maxY - minY, 5);
    }
  });

  it('falls back to MediaBox when CropBox is not explicitly set on a pdf-lib page', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const geom = getPageGeometryFromPdfLibPage(page);
    expect(geom).toEqual({
      cropBox: { x: 0, y: 0, width: 612, height: 792 },
      rotation: 0,
    });
  });
});
