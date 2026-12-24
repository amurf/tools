import { describe, expect, it } from 'vite-plus/test';
import { IOS_MAX_CANVAS_PIXELS } from '@suite/core';
import {
  DESKTOP_MAX_STITCH_PIXELS,
  ID_SHEET_DPI,
  ISO_ID1_MM,
  PAPER_DIMENSIONS_MM,
  clampStitchDimensions,
  computeStitchLayout,
  getRotatedDimensions,
  type StitchImageDescriptor,
  type StitchLayoutOptions,
} from './stitch-layout.ts';

function baseOptions(overrides: Partial<StitchLayoutOptions> = {}): StitchLayoutOptions {
  return {
    mode: 'vertical',
    gapPx: 0,
    marginPx: 0,
    gridColumns: 2,
    idSheetPaper: 'a4',
    idSheetSizing: 'iso-id1',
    seamTrims: [],
    isMobile: false,
    isIosSafari: false,
    ...overrides,
  };
}

describe('stitch layout geometry, seam trims, and canvas clamping', () => {
  it('swaps width and height for 90° and 270° rotations', () => {
    expect(getRotatedDimensions(1200, 800, 0)).toEqual({ width: 1200, height: 800 });
    expect(getRotatedDimensions(1200, 800, 90)).toEqual({ width: 800, height: 1200 });
    expect(getRotatedDimensions(1200, 800, 180)).toEqual({ width: 1200, height: 800 });
    expect(getRotatedDimensions(1200, 800, 270)).toEqual({ width: 800, height: 1200 });
  });

  it('computes Vertical Stitch layout with width normalization, gap, margin, and rotation', () => {
    const items: StitchImageDescriptor[] = [
      { id: 'a', naturalWidth: 600, naturalHeight: 1000, rotation: 0 },
      { id: 'b', naturalWidth: 1200, naturalHeight: 600, rotation: 90 }, // rotated -> 600x1200
    ];

    const plan = computeStitchLayout(
      items,
      baseOptions({ mode: 'vertical', gapPx: 16, marginPx: 20 }),
    );
    expect(plan.wasClamped).toBe(false);
    expect(plan.width).toBe(600 + 40);
    expect(plan.height).toBe(1000 + 1200 + 16 + 40);
    expect(plan.placements).toHaveLength(2);
    expect(plan.placements[0]).toMatchObject({
      itemId: 'a',
      dx: 20,
      dy: 20,
      dw: 600,
      dh: 1000,
    });
    expect(plan.placements[1]).toMatchObject({
      itemId: 'b',
      rotation: 90,
      dx: 20,
      dy: 20 + 1000 + 16,
      dw: 600,
      dh: 1200,
    });
  });

  it('applies per-seam bottomTrimPx, topTrimPx, and overlapPx cropping in Vertical Stitch', () => {
    const items: StitchImageDescriptor[] = [
      { id: 's1', naturalWidth: 1000, naturalHeight: 2000, rotation: 0 },
      { id: 's2', naturalWidth: 500, naturalHeight: 1000, rotation: 0 }, // normalized 2x -> 1000x2000
    ];

    const plan = computeStitchLayout(
      items,
      baseOptions({
        mode: 'vertical',
        seamTrims: [{ bottomTrimPx: 80, topTrimPx: 120, overlapPx: 200 }],
      }),
    );

    // s1 visible normalized height: 2000 - 80 = 1920
    // s2 visible normalized height: 2000 - (120 + 200) = 1680 (source sy = 320 / 2 = 160, sh = 840)
    expect(plan.width).toBe(1000);
    expect(plan.height).toBe(1920 + 1680);
    expect(plan.placements[0]?.sourceCrop).toEqual({
      sx: 0,
      sy: 0,
      sw: 1000,
      sh: 1920,
    });
    expect(plan.placements[1]?.sourceCrop).toEqual({
      sx: 0,
      sy: 160,
      sw: 500,
      sh: 840,
    });
    expect(plan.placements[1]?.dy).toBe(1920);
    expect(plan.placements[1]?.dh).toBe(1680);
  });

  it('clamps excessive seam trims so every image retains at least 1px of visible height', () => {
    const items: StitchImageDescriptor[] = [
      { id: 's1', naturalWidth: 400, naturalHeight: 200, rotation: 0 },
      { id: 's2', naturalWidth: 400, naturalHeight: 200, rotation: 0 },
    ];

    const plan = computeStitchLayout(
      items,
      baseOptions({
        mode: 'vertical',
        seamTrims: [{ bottomTrimPx: 999, topTrimPx: 500, overlapPx: 500 }],
      }),
    );

    expect(plan.placements[0]?.dh).toBe(1);
    expect(plan.placements[1]?.dh).toBe(1);
    expect(plan.height).toBe(2);
  });

  it('computes Horizontal Side-by-Side layout matching tallest height', () => {
    const items: StitchImageDescriptor[] = [
      { id: 'left', naturalWidth: 400, naturalHeight: 800, rotation: 0 },
      { id: 'right', naturalWidth: 200, naturalHeight: 400, rotation: 0 }, // scaled 2x -> 400x800
    ];

    const plan = computeStitchLayout(
      items,
      baseOptions({ mode: 'horizontal', gapPx: 24, marginPx: 10 }),
    );
    expect(plan.width).toBe(400 + 400 + 24 + 20);
    expect(plan.height).toBe(800 + 20);
    expect(plan.placements[0]).toMatchObject({ dx: 10, dy: 10, dw: 400, dh: 800 });
    expect(plan.placements[1]).toMatchObject({ dx: 434, dy: 10, dw: 400, dh: 800 });
  });

  it('computes Clean Grid layout for 2xN and 3xN with uniform cells', () => {
    const items: StitchImageDescriptor[] = [
      { id: '1', naturalWidth: 400, naturalHeight: 300, rotation: 0 },
      { id: '2', naturalWidth: 400, naturalHeight: 300, rotation: 0 },
      { id: '3', naturalWidth: 400, naturalHeight: 300, rotation: 0 },
      { id: '4', naturalWidth: 400, naturalHeight: 300, rotation: 0 },
    ];

    const grid2 = computeStitchLayout(
      items,
      baseOptions({ mode: 'grid', gridColumns: 2, gapPx: 20, marginPx: 15 }),
    );
    expect(grid2.width).toBe(2 * 400 + 20 + 30);
    expect(grid2.height).toBe(2 * 300 + 20 + 30);
    expect(grid2.placements[3]).toMatchObject({
      itemId: '4',
      dx: 15 + 400 + 20,
      dy: 15 + 300 + 20,
      dw: 400,
      dh: 300,
    });

    const grid3 = computeStitchLayout(
      items,
      baseOptions({ mode: 'grid', gridColumns: 3, gapPx: 10, marginPx: 0 }),
    );
    expect(grid3.width).toBe(3 * 400 + 2 * 10);
    expect(grid3.height).toBe(2 * 300 + 10);
  });

  it('computes ID Card Sheet with exact ISO/IEC 7810 ID-1 proportions centered on A4 and US Letter', () => {
    const idRatio = ISO_ID1_MM.width / ISO_ID1_MM.height;
    const frontBack: StitchImageDescriptor[] = [
      { id: 'front', naturalWidth: Math.round(1000 * idRatio), naturalHeight: 1000, rotation: 0 },
      { id: 'back', naturalWidth: Math.round(1000 * idRatio), naturalHeight: 1000, rotation: 0 },
    ];

    const a4Plan = computeStitchLayout(
      frontBack,
      baseOptions({ mode: 'id-sheet', idSheetPaper: 'a4', idSheetSizing: 'iso-id1', gapPx: 0 }),
    );
    const expectedA4W = Math.round((PAPER_DIMENSIONS_MM.a4.width / 25.4) * ID_SHEET_DPI);
    const expectedA4H = Math.round((PAPER_DIMENSIONS_MM.a4.height / 25.4) * ID_SHEET_DPI);
    const expectedCardW = Math.round((ISO_ID1_MM.width / 25.4) * ID_SHEET_DPI);
    const expectedCardH = Math.round((ISO_ID1_MM.height / 25.4) * ID_SHEET_DPI);

    expect(a4Plan.width).toBe(expectedA4W);
    expect(a4Plan.height).toBe(expectedA4H);
    expect(a4Plan.wasClamped).toBe(false);
    expect(a4Plan.placements).toHaveLength(2);
    // Exact ISO ID-1 dimensions (+/- 1px rounding)
    expect(Math.abs((a4Plan.placements[0]?.dw ?? 0) - expectedCardW)).toBeLessThanOrEqual(1);
    expect(Math.abs((a4Plan.placements[0]?.dh ?? 0) - expectedCardH)).toBeLessThanOrEqual(1);
    // Horizontally centered on A4 sheet
    const frontCenterX = (a4Plan.placements[0]?.dx ?? 0) + (a4Plan.placements[0]?.dw ?? 0) / 2;
    expect(Math.abs(frontCenterX - expectedA4W / 2)).toBeLessThanOrEqual(1);
    // Vertically symmetric front & back
    const topSpace = a4Plan.placements[0]?.dy ?? 0;
    const bottomEdge = (a4Plan.placements[1]?.dy ?? 0) + (a4Plan.placements[1]?.dh ?? 0);
    const bottomSpace = expectedA4H - bottomEdge;
    expect(Math.abs(topSpace - bottomSpace)).toBeLessThanOrEqual(2);

    const letterPlan = computeStitchLayout(
      frontBack,
      baseOptions({ mode: 'id-sheet', idSheetPaper: 'letter', idSheetSizing: 'iso-id1' }),
    );
    expect(letterPlan.width).toBe(
      Math.round((PAPER_DIMENSIONS_MM.letter.width / 25.4) * ID_SHEET_DPI),
    );
    expect(letterPlan.height).toBe(
      Math.round((PAPER_DIMENSIONS_MM.letter.height / 25.4) * ID_SHEET_DPI),
    );

    // Fit Width mode expands cards wider than ISO ID-1 while staying inside printable sheet bounds
    const fitPlan = computeStitchLayout(
      frontBack,
      baseOptions({ mode: 'id-sheet', idSheetPaper: 'a4', idSheetSizing: 'fit-width' }),
    );
    expect(fitPlan.placements[0]?.dw ?? 0).toBeGreaterThan(expectedCardW);
    expect((fitPlan.placements[1]?.dy ?? 0) + (fitPlan.placements[1]?.dh ?? 0)).toBeLessThan(
      expectedA4H,
    );
  });

  it('auto-clamps stitched canvas to <= 16 MP on mobile and <= 64 MP on desktop while preserving aspect ratio', () => {
    // Tall mobile strip under 16 MP (1200 x 13000 = 15.6 MP) should NOT be clamped
    const safeTall = clampStitchDimensions(1200, 13000, { isMobile: true, isIosSafari: true });
    expect(safeTall.wasClamped).toBe(false);
    expect(safeTall.width).toBe(1200);
    expect(safeTall.height).toBe(13000);

    // Oversized mobile strip (3000 x 10000 = 30 MP > 16.77 MP) MUST clamp strictly <= 16,777,216 px
    const clampedMobile = clampStitchDimensions(3000, 10000, { isMobile: true, isIosSafari: true });
    expect(clampedMobile.wasClamped).toBe(true);
    expect(clampedMobile.width * clampedMobile.height).toBeLessThanOrEqual(IOS_MAX_CANVAS_PIXELS);
    const originalAspect = 3000 / 10000;
    const clampedAspect = clampedMobile.width / clampedMobile.height;
    expect(Math.abs(clampedAspect - originalAspect)).toBeLessThan(0.005);

    // Oversized desktop strip (8000 x 12000 = 96 MP > 64 MP) MUST clamp strictly <= 64 MP
    const clampedDesktop = clampStitchDimensions(8000, 12000, {
      isMobile: false,
      isIosSafari: false,
    });
    expect(clampedDesktop.wasClamped).toBe(true);
    expect(clampedDesktop.width * clampedDesktop.height).toBeLessThanOrEqual(
      DESKTOP_MAX_STITCH_PIXELS,
    );
    expect(Math.abs(clampedDesktop.width / clampedDesktop.height - 8000 / 12000)).toBeLessThan(
      0.005,
    );
  });
});
