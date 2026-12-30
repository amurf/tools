import { describe, expect, it } from 'vite-plus/test';
import {
  applyHomography,
  computeRectifiedDimensions,
  DEFAULT_SCAN_QUAD,
  dewarpRgba,
  rotateQuadClockwise90,
  solveHomography,
  suggestDocumentQuad,
  validateQuad,
  type QuadCorners,
} from './homography.ts';

describe('homography solver and perspective dewarp', () => {
  it('maps a known skewed synthetic quadrilateral back to an axis-aligned rectangle within sub-pixel tolerance', () => {
    // True perspective trapezoid (wider at bottom, narrower & tilted at top)
    const srcQuad: QuadCorners = [
      { x: 140, y: 80 },
      { x: 460, y: 110 },
      { x: 540, y: 620 },
      { x: 60, y: 590 },
    ];
    const dstRect: QuadCorners = [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 400, y: 600 },
      { x: 0, y: 600 },
    ];

    const h = solveHomography(srcQuad, dstRect);
    expect(h).not.toBeNull();
    if (!h) throw new Error('Expected valid homography matrix');

    // Every corner maps within < 0.001 px
    for (let i = 0; i < 4; i += 1) {
      const srcPt = srcQuad[i];
      const dstPt = dstRect[i];
      if (!srcPt || !dstPt) throw new Error('Expected corner');
      const mapped = applyHomography(h, srcPt);
      expect(Math.abs(mapped.x - dstPt.x)).toBeLessThan(1e-4);
      expect(Math.abs(mapped.y - dstPt.y)).toBeLessThan(1e-4);
    }

    // Round-trip via inverse homography on arbitrary interior points
    const hInv = solveHomography(dstRect, srcQuad);
    expect(hInv).not.toBeNull();
    if (!hInv) throw new Error('Expected inverse homography');

    const interiorTargets = [
      { x: 200, y: 300 },
      { x: 85.5, y: 142.25 },
      { x: 320, y: 510 },
    ];
    for (const target of interiorTargets) {
      const projectedInSrc = applyHomography(hInv, target);
      const recovered = applyHomography(h, projectedInSrc);
      expect(Math.abs(recovered.x - target.x)).toBeLessThan(1e-4);
      expect(Math.abs(recovered.y - target.y)).toBeLessThan(1e-4);
    }
  });

  it('rejects degenerate, collinear, self-intersecting, and non-finite quads cleanly without NaN', () => {
    const collinearQuad: QuadCorners = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 200, y: 200 },
      { x: 300, y: 300 },
    ];
    expect(validateQuad(collinearQuad).valid).toBe(false);
    expect(solveHomography(collinearQuad, DEFAULT_SCAN_QUAD)).toBeNull();

    const bowTieQuad: QuadCorners = [
      { x: 0, y: 0 },
      { x: 200, y: 200 },
      { x: 200, y: 0 },
      { x: 0, y: 200 },
    ];
    expect(validateQuad(bowTieQuad).valid).toBe(false);
    expect(
      solveHomography(bowTieQuad, [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ]),
    ).toBeNull();

    const nanQuad: QuadCorners = [
      { x: Number.NaN, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    expect(validateQuad(nanQuad).valid).toBe(false);
    expect(
      solveHomography(nanQuad, [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ]),
    ).toBeNull();

    const collapsedQuad: QuadCorners = [
      { x: 50, y: 50 },
      { x: 50, y: 50 },
      { x: 50, y: 50 },
      { x: 50, y: 50 },
    ];
    expect(validateQuad(collapsedQuad).valid).toBe(false);
    expect(() => dewarpRgba(new Uint8ClampedArray(16), 2, 2, collinearQuad, 4, 4)).toThrow(
      /collinear|degenerate|convex|valid/i,
    );
  });

  it('dewarps a skewed synthetic checkerboard document back into an axis-aligned rectangle', () => {
    const srcW = 200;
    const srcH = 200;
    const dstW = 80;
    const dstH = 80;

    // Skewed quad inside the 200x200 source image
    const quad: QuadCorners = [
      { x: 45, y: 30 },
      { x: 155, y: 40 },
      { x: 175, y: 170 },
      { x: 25, y: 160 },
    ];
    const unitRect: QuadCorners = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    // Map source pixels to unit square (u, v) to paint a ground-truth 2x2 quadrant pattern:
    // TL = Red (240, 20, 20), TR = Green (20, 220, 20), BL = Blue (20, 20, 240), BR = White (245, 245, 245)
    const srcToUnit = solveHomography(quad, unitRect);
    expect(srcToUnit).not.toBeNull();
    if (!srcToUnit) throw new Error('Expected srcToUnit');

    const srcRgba = new Uint8ClampedArray(srcW * srcH * 4);
    for (let y = 0; y < srcH; y += 1) {
      for (let x = 0; x < srcW; x += 1) {
        const uv = applyHomography(srcToUnit, { x, y });
        const idx = (y * srcW + x) * 4;
        if (uv.x >= 0 && uv.x <= 1 && uv.y >= 0 && uv.y <= 1) {
          if (uv.x < 0.5 && uv.y < 0.5) {
            srcRgba[idx] = 240;
            srcRgba[idx + 1] = 20;
            srcRgba[idx + 2] = 20;
          } else if (uv.x >= 0.5 && uv.y < 0.5) {
            srcRgba[idx] = 20;
            srcRgba[idx + 1] = 220;
            srcRgba[idx + 2] = 20;
          } else if (uv.x < 0.5 && uv.y >= 0.5) {
            srcRgba[idx] = 20;
            srcRgba[idx + 1] = 20;
            srcRgba[idx + 2] = 240;
          } else {
            srcRgba[idx] = 245;
            srcRgba[idx + 1] = 245;
            srcRgba[idx + 2] = 245;
          }
          srcRgba[idx + 3] = 255;
        } else {
          // Dark table background
          srcRgba[idx] = 30;
          srcRgba[idx + 1] = 30;
          srcRgba[idx + 2] = 30;
          srcRgba[idx + 3] = 255;
        }
      }
    }

    const dewarped = dewarpRgba(srcRgba, srcW, srcH, quad, dstW, dstH);
    expect(dewarped.length).toBe(dstW * dstH * 4);

    // Sample center of each of the 4 rectified quadrants
    const sample = (x: number, y: number) => {
      const idx = (y * dstW + x) * 4;
      return [dewarped[idx], dewarped[idx + 1], dewarped[idx + 2]];
    };

    const [tlR, tlG, tlB] = sample(20, 20);
    expect(tlR).toBeGreaterThan(220);
    expect(tlG).toBeLessThan(40);
    expect(tlB).toBeLessThan(40);

    const [trR, trG, trB] = sample(60, 20);
    expect(trR).toBeLessThan(40);
    expect(trG).toBeGreaterThan(200);
    expect(trB).toBeLessThan(40);

    const [blR, blG, blB] = sample(20, 60);
    expect(blR).toBeLessThan(40);
    expect(blG).toBeLessThan(40);
    expect(blB).toBeGreaterThan(220);

    const [brR, brG, brB] = sample(60, 60);
    expect(brR).toBeGreaterThan(230);
    expect(brG).toBeGreaterThan(230);
    expect(brB).toBeGreaterThan(230);
  });

  it('computes preset aspect ratios and enforces desktop/mobile output dimension clamps', () => {
    const hugeQuad: QuadCorners = [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 5600 },
      { x: 0, y: 5600 },
    ];

    const desktopA4 = computeRectifiedDimensions(hugeQuad, 'a4', { isMobile: false });
    expect(desktopA4.width).toBeLessThanOrEqual(2480);
    expect(desktopA4.height).toBeLessThanOrEqual(3508);
    expect(desktopA4.width * desktopA4.height).toBeLessThanOrEqual(16_777_216);
    expect(desktopA4.wasClamped).toBe(true);
    expect(Math.abs(desktopA4.height / desktopA4.width - Math.SQRT2)).toBeLessThan(0.02);

    const mobileA4 = computeRectifiedDimensions(hugeQuad, 'a4', { isMobile: true });
    expect(mobileA4.width).toBeLessThanOrEqual(1654);
    expect(mobileA4.height).toBeLessThanOrEqual(2339);
    expect(mobileA4.wasClamped).toBe(true);

    const smallQuad: QuadCorners = [
      { x: 0, y: 0 },
      { x: 600, y: 0 },
      { x: 600, y: 400 },
      { x: 0, y: 400 },
    ];
    const idCard = computeRectifiedDimensions(smallQuad, 'id-card', { isMobile: false });
    expect(Math.abs(idCard.width / idCard.height - 85.6 / 53.98)).toBeLessThan(0.03);
  });

  it('rotates normalized quad corners clockwise by 90 degrees while preserving TL/TR/BR/BL order', () => {
    const original: QuadCorners = [
      { x: 0.1, y: 0.2 },
      { x: 0.8, y: 0.15 },
      { x: 0.85, y: 0.9 },
      { x: 0.15, y: 0.85 },
    ];
    const rotatedOnce = rotateQuadClockwise90(original);
    expect(validateQuad(rotatedOnce).valid).toBe(true);
    // Clockwise 90° maps (x, y) -> (1 - y, x) and shifts BL->TL, TL->TR, TR->BR, BR->BL
    const expectedOnce: QuadCorners = [
      { x: 0.15, y: 0.15 },
      { x: 0.8, y: 0.1 },
      { x: 0.85, y: 0.8 },
      { x: 0.1, y: 0.85 },
    ];
    for (let i = 0; i < 4; i += 1) {
      expect(rotatedOnce[i]?.x).toBeCloseTo(expectedOnce[i]?.x ?? 0, 5);
      expect(rotatedOnce[i]?.y).toBeCloseTo(expectedOnce[i]?.y ?? 0, 5);
    }

    let q = rotatedOnce;
    for (let i = 0; i < 3; i += 1) {
      q = rotateQuadClockwise90(q);
      expect(validateQuad(q).valid).toBe(true);
    }
    for (let i = 0; i < 4; i += 1) {
      expect(q[i]?.x).toBeCloseTo(original[i]?.x ?? 0, 5);
      expect(q[i]?.y).toBeCloseTo(original[i]?.y ?? 0, 5);
    }
  });

  it('suggests corners around a bright document sheet on a dark desk and falls back safely on uniform images', () => {
    const w = 160;
    const h = 120;
    const deskRgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const insideSheet = x >= 32 && x <= 128 && y >= 18 && y <= 102;
        const v = insideSheet ? 245 : 35;
        deskRgba[idx] = v;
        deskRgba[idx + 1] = v;
        deskRgba[idx + 2] = v;
        deskRgba[idx + 3] = 255;
      }
    }

    const suggested = suggestDocumentQuad(deskRgba, w, h);
    expect(validateQuad(suggested).valid).toBe(true);
    expect(suggested[0].x).toBeGreaterThan(0.12);
    expect(suggested[0].x).toBeLessThan(0.28);
    expect(suggested[1].x).toBeGreaterThan(0.72);
    expect(suggested[1].x).toBeLessThan(0.88);
    expect(suggested[0].y).toBeGreaterThan(0.08);
    expect(suggested[0].y).toBeLessThan(0.24);
    expect(suggested[2].y).toBeGreaterThan(0.76);
    expect(suggested[2].y).toBeLessThan(0.92);

    // Uniform flat grey image falls back cleanly to a valid inset quad
    const flat = new Uint8ClampedArray(w * h * 4).fill(128);
    const fallback = suggestDocumentQuad(flat, w, h);
    expect(validateQuad(fallback).valid).toBe(true);
  });
});
