// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vite-plus/test';
import {
  computeWorkingCanvasSize,
  createHistory,
  hasAnyVisualEdits,
  INITIAL_EDITOR_STATE,
  normalizeRectFromPoints,
  pushHistory,
  redoHistory,
  remapOperationsForCrop,
  remapOperationsForFlipH,
  remapOperationsForRotate90,
  renderEditedCanvas,
  rotateClockwise,
  undoHistory,
} from './editor-engine.ts';

describe('Image Editor engine state, transforms, and mobile clamping', () => {
  it('tracks undo/redo history cleanly across transforms and operations', () => {
    let history = createHistory(INITIAL_EDITOR_STATE);
    expect(hasAnyVisualEdits(history.present)).toBe(false);

    const rotated = {
      ...history.present,
      rotation: rotateClockwise(history.present.rotation),
    };
    history = pushHistory(history, rotated);
    expect(history.present.rotation).toBe(90);
    expect(hasAnyVisualEdits(history.present)).toBe(true);

    const withRedact = {
      ...history.present,
      operations: [
        ...history.present.operations,
        {
          kind: 'redact-box' as const,
          rect: normalizeRectFromPoints({ x: 0.75, y: 0.5 }, { x: 0.25, y: 0.25 }),
        },
      ],
    };
    history = pushHistory(history, withRedact);
    expect(history.present.operations).toHaveLength(1);
    expect(history.present.operations[0]).toMatchObject({
      kind: 'redact-box',
      rect: { x: 0.25, y: 0.25, width: 0.5, height: 0.25 },
    });

    history = undoHistory(history);
    expect(history.present.operations).toHaveLength(0);
    expect(history.present.rotation).toBe(90);

    history = undoHistory(history);
    expect(history.present.rotation).toBe(0);
    expect(hasAnyVisualEdits(history.present)).toBe(false);

    history = redoHistory(history);
    expect(history.present.rotation).toBe(90);
  });

  it('auto-clamps working Canvas to 4096 px max edge on mobile and preserves full resolution on desktop', () => {
    expect(computeWorkingCanvasSize(6000, 4000, true)).toEqual({
      width: 4096,
      height: 2731,
      scaledForMobile: true,
    });

    expect(computeWorkingCanvasSize(3000, 5000, true)).toEqual({
      width: 2458,
      height: 4096,
      scaledForMobile: true,
    });

    expect(computeWorkingCanvasSize(6000, 4000, false)).toEqual({
      width: 6000,
      height: 4000,
      scaledForMobile: false,
    });

    expect(computeWorkingCanvasSize(1920, 1080, true)).toEqual({
      width: 1920,
      height: 1080,
      scaledForMobile: false,
    });
  });

  it('preserves and remaps redactions cleanly across 90° rotation, flip, and crop', () => {
    // Use an asymmetric box (x=0.1, width=0.3) so horizontal flip produces a distinct x=0.6
    const redact = [
      { kind: 'redact-box' as const, rect: { x: 0.1, y: 0.25, width: 0.3, height: 0.25 } },
    ];
    const rotated = remapOperationsForRotate90(redact);
    expect(rotated[0]).toMatchObject({
      kind: 'redact-box',
      rect: { x: 0.5, y: 0.1, width: 0.25, height: 0.3 },
    });

    const flipped = remapOperationsForFlipH(redact);
    expect(flipped[0]?.kind).toBe('redact-box');
    if (flipped[0]?.kind === 'redact-box') {
      expect(flipped[0].rect.x).toBeCloseTo(0.6, 5);
      expect(flipped[0].rect.y).toBeCloseTo(0.25, 5);
      expect(flipped[0].rect.width).toBeCloseTo(0.3, 5);
      expect(flipped[0].rect.height).toBeCloseTo(0.25, 5);
    }

    const cropped = remapOperationsForCrop(redact, { x: 0, y: 0, width: 0.5, height: 0.5 });
    expect(cropped).toHaveLength(1);
    expect(cropped[0]?.kind).toBe('redact-box');
    if (cropped[0]?.kind === 'redact-box') {
      expect(cropped[0].rect.x).toBeCloseTo(0.2, 5);
      expect(cropped[0].rect.y).toBeCloseTo(0.5, 5);
      expect(cropped[0].rect.width).toBeCloseTo(0.6, 5);
      expect(cropped[0].rect.height).toBeCloseTo(0.5, 5);
    }
  });

  it('applies scale before rotate in renderEditedCanvas so Flip H/V aligns with rotated screen coordinates', () => {
    const calls: string[] = [];
    const origGetContext = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'getContext',
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value() {
        return {
          save: vi.fn(),
          restore: vi.fn(),
          translate: vi.fn(() => calls.push('translate')),
          scale: vi.fn(() => calls.push('scale')),
          rotate: vi.fn(() => calls.push('rotate')),
          drawImage: vi.fn(() => calls.push('drawImage')),
          clearRect: vi.fn(),
          fillRect: vi.fn(),
        };
      },
    });

    try {
      const targetCanvas = document.createElement('canvas');
      const img = document.createElement('img');
      Object.defineProperty(img, 'naturalWidth', { value: 400 });
      Object.defineProperty(img, 'naturalHeight', { value: 200 });

      const result = renderEditedCanvas(
        targetCanvas,
        img,
        {
          rotation: 90,
          flipH: true,
          flipV: false,
          crop: null,
          operations: [],
        },
        { isMobile: false },
      );

      expect(result).toEqual({ width: 200, height: 400, scaledForMobile: false });
      const scaleIdx = calls.indexOf('scale');
      const rotateIdx = calls.indexOf('rotate');
      expect(scaleIdx).toBeGreaterThan(-1);
      expect(rotateIdx).toBeGreaterThan(-1);
      expect(scaleIdx).toBeLessThan(rotateIdx);
    } finally {
      if (origGetContext) {
        Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
      }
    }
  });
});
