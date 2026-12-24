import { describe, expect, it } from 'vite-plus/test';
import {
  HANDLE_TOUCH_SIZE_CSS_PX,
  applyStampResize,
  buildSignedFilename,
  clampStampRect,
  createCenteredStampRect,
  hitTestPageStamps,
  moveStampRect,
  type PlacedStamp,
} from './sign-types.ts';

function makePlacedStamp(overrides: Partial<PlacedStamp> = {}): PlacedStamp {
  return {
    id: 'stamp-1',
    assetId: 'asset-1',
    kind: 'image',
    label: 'Signature',
    pageIndex: 0,
    rect: { x: 0.2, y: 0.3, width: 0.3, height: 0.12 },
    aspectRatio: 2.5,
    ...overrides,
  };
}

describe('tool-sign interactive placement, >= 44px touch handle hit-testing, and bounds clamping', () => {
  it('enforces >= 44px touch target size for resize and delete handles', () => {
    expect(HANDLE_TOUCH_SIZE_CSS_PX).toBeGreaterThanOrEqual(44);
  });

  it('hits delete and resize handles on selected stamps before falling back to body drag', () => {
    const stamp = makePlacedStamp({
      rect: { x: 0.2, y: 0.3, width: 0.3, height: 0.12 },
    });
    const viewport = { width: 500, height: 700 };

    // Top-right corner (x=0.5, y=0.3) -> delete handle
    expect(hitTestPageStamps([stamp], stamp.id, { x: 0.5, y: 0.3 }, viewport)).toEqual({
      stampId: stamp.id,
      target: 'delete',
    });

    // Slightly outside corner within half of 44px touch radius still hits delete handle
    const dxNorm = 18 / viewport.width;
    const dyNorm = -18 / viewport.height;
    expect(
      hitTestPageStamps([stamp], stamp.id, { x: 0.5 + dxNorm, y: 0.3 + dyNorm }, viewport),
    ).toEqual({ stampId: stamp.id, target: 'delete' });

    // Bottom-right corner (x=0.5, y=0.42) -> resize handle
    expect(hitTestPageStamps([stamp], stamp.id, { x: 0.5, y: 0.42 }, viewport)).toEqual({
      stampId: stamp.id,
      target: 'resize',
    });

    // Center of stamp -> body drag
    expect(hitTestPageStamps([stamp], stamp.id, { x: 0.35, y: 0.36 }, viewport)).toEqual({
      stampId: stamp.id,
      target: 'move',
    });

    // Far away -> null
    expect(hitTestPageStamps([stamp], stamp.id, { x: 0.02, y: 0.02 }, viewport)).toBeNull();
  });

  it('picks resize over delete when clicking the bottom-right handle of a short stamp', () => {
    // Short date/signature stamp (0.028 * 700 = 19.6px tall < 22px handle half-size)
    const shortStamp = makePlacedStamp({
      rect: { x: 0.2, y: 0.3, width: 0.2, height: 0.028 },
    });
    const viewport = { width: 500, height: 700 };

    // Bottom-right corner (x=0.4, y=0.328) is closer to resize than delete
    expect(hitTestPageStamps([shortStamp], shortStamp.id, { x: 0.4, y: 0.328 }, viewport)).toEqual({
      stampId: shortStamp.id,
      target: 'resize',
    });

    // Top-right corner (x=0.4, y=0.3) is closer to delete than resize
    expect(hitTestPageStamps([shortStamp], shortStamp.id, { x: 0.4, y: 0.3 }, viewport)).toEqual({
      stampId: shortStamp.id,
      target: 'delete',
    });
  });

  it('prefers topmost overlapping stamp on hit-test', () => {
    const bottom = makePlacedStamp({
      id: 'bottom',
      rect: { x: 0.2, y: 0.2, width: 0.3, height: 0.15 },
    });
    const top = makePlacedStamp({
      id: 'top',
      rect: { x: 0.25, y: 0.22, width: 0.3, height: 0.15 },
    });

    const hit = hitTestPageStamps(
      [bottom, top],
      null,
      { x: 0.3, y: 0.28 },
      {
        width: 600,
        height: 800,
      },
    );
    expect(hit).toEqual({ stampId: 'top', target: 'move' });
  });

  it('clamps move and aspect-locked resize within 0..1 page bounds', () => {
    const start = { x: 0.2, y: 0.3, width: 0.3, height: 0.1 };
    expect(moveStampRect(start, -0.5, -0.5)).toEqual({ x: 0, y: 0, width: 0.3, height: 0.1 });
    expect(moveStampRect(start, 0.9, 0.95)).toEqual({ x: 0.7, y: 0.9, width: 0.3, height: 0.1 });

    // Aspect-locked resize on a 600x800 page (aspect 0.75) for a 2.5:1 signature
    const resized = applyStampResize(start, 0.7, 0.5, {
      aspectRatio: 2.5,
      pageAspectRatio: 600 / 800,
    });
    expect(resized.x).toBe(0.2);
    expect(resized.y).toBe(0.3);
    expect(resized.width).toBeCloseTo(0.5, 4);
    // visual width / visual height = (w * 600) / (h * 800) = 2.5 => h = (0.5 * 0.75) / 2.5 = 0.15
    expect(resized.height).toBeCloseTo(0.15, 4);

    // Tiny drag clamps to minimum visible size
    const tiny = applyStampResize(start, 0.201, 0.301, {
      aspectRatio: 2.5,
      pageAspectRatio: 600 / 800,
    });
    expect(tiny.width).toBeGreaterThanOrEqual(0.06);
    expect(tiny.height).toBeGreaterThanOrEqual(0.02);

    expect(clampStampRect({ x: -0.2, y: 1.2, width: 1.5, height: 0.2 })).toEqual({
      x: 0,
      y: 0.8,
      width: 1,
      height: 0.2,
    });
  });

  it('creates well-proportioned centered initial rects and clean -signed.pdf export filenames', () => {
    const centered = createCenteredStampRect(3.0, 600 / 800, 0);
    expect(centered.x).toBeGreaterThan(0.1);
    expect(centered.x + centered.width).toBeLessThan(0.95);
    expect(centered.y).toBeGreaterThan(0.1);
    expect(centered.y + centered.height).toBeLessThan(0.95);

    expect(buildSignedFilename('apartment-lease.pdf')).toBe('apartment-lease-signed.pdf');
    expect(buildSignedFilename('NDA.PDF')).toBe('NDA-signed.pdf');
    expect(buildSignedFilename('contract')).toBe('contract-signed.pdf');
    expect(buildSignedFilename('  ')).toBe('document-signed.pdf');
  });
});
