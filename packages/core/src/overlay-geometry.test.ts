import { describe, expect, it, vi } from 'vite-plus/test';
import {
  OVERLAY_HANDLE_TOUCH_SIZE_CSS_PX,
  clampOverlayRect,
  drawOverlaySelectionHandles,
  hitTestOverlayRects,
  moveOverlayRect,
  resizeOverlayRect,
} from './overlay-geometry.ts';

describe('overlay-geometry shared interaction module', () => {
  it('clamps, moves, and resizes normalized boxes with optional aspect locking', () => {
    const bounds = { minWidth: 0.05, minHeight: 0.025 };
    expect(clampOverlayRect({ x: -0.2, y: 1.4, width: 1.5, height: 0.2 }, bounds)).toEqual({
      x: 0,
      y: 0.8,
      width: 1,
      height: 0.2,
    });

    const start = { x: 0.2, y: 0.3, width: 0.3, height: 0.1 };
    expect(moveOverlayRect(start, 0.9, -0.5, bounds)).toEqual({
      x: 0.7,
      y: 0,
      width: 0.3,
      height: 0.1,
    });

    const locked = resizeOverlayRect(start, 0.7, 0.5, {
      ...bounds,
      aspectRatio: 2.5,
      pageAspectRatio: 0.75,
      lockAspect: true,
    });
    expect(locked.width).toBeCloseTo(0.5, 4);
    expect(locked.height).toBeCloseTo(0.15, 4);

    const unlocked = resizeOverlayRect(start, 0.65, 0.6, {
      ...bounds,
      aspectRatio: 2.5,
      pageAspectRatio: 0.75,
      lockAspect: false,
    });
    expect(unlocked.width).toBeCloseTo(0.45, 4);
    expect(unlocked.height).toBeCloseTo(0.3, 4);
  });

  it('disambiguates overlapping >= 44px delete and resize handles on short overlays by strictly closer center', () => {
    expect(OVERLAY_HANDLE_TOUCH_SIZE_CSS_PX).toBeGreaterThanOrEqual(44);
    const viewport = { width: 500, height: 700 };
    const shortItem = { id: 'short-1', rect: { x: 0.2, y: 0.3, width: 0.2, height: 0.028 } };

    // Bottom-right corner -> resize
    expect(
      hitTestOverlayRects({
        items: [shortItem],
        selectedId: 'short-1',
        point: { x: 0.4, y: 0.328 },
        viewport,
      }),
    ).toEqual({ id: 'short-1', target: 'resize' });

    // Top-right corner -> delete
    expect(
      hitTestOverlayRects({
        items: [shortItem],
        selectedId: 'short-1',
        point: { x: 0.4, y: 0.3 },
        viewport,
      }),
    ).toEqual({ id: 'short-1', target: 'delete' });
  });

  it('draws selection dashed box and both delete/resize circular handles on Canvas 2D', () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      setLineDash: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 0,
    };

    drawOverlaySelectionHandles(ctx, { x: 100, y: 120, width: 200, height: 80 }, 1.5);

    expect(ctx.save).toHaveBeenCalledTimes(1);
    expect(ctx.restore).toHaveBeenCalledTimes(1);
    expect(ctx.setLineDash).toHaveBeenNthCalledWith(1, [7.5, 6]);
    expect(ctx.setLineDash).toHaveBeenNthCalledWith(2, []);
    expect(ctx.strokeRect).toHaveBeenCalledWith(100, 120, 200, 80);
    expect(ctx.arc).toHaveBeenCalledTimes(2);
    expect(ctx.arc).toHaveBeenNthCalledWith(1, 300, 120, 16.5, 0, Math.PI * 2);
    expect(ctx.arc).toHaveBeenNthCalledWith(2, 300, 200, 16.5, 0, Math.PI * 2);
    expect(ctx.fill).toHaveBeenCalledTimes(2);
    expect(ctx.stroke).toHaveBeenCalledTimes(4);
  });
});
