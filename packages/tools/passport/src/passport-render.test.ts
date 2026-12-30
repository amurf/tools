import { describe, expect, it } from 'vite-plus/test';
import { getPassportPresetById, resolvePhotoDimensions } from './passport-presets.ts';
import {
  INITIAL_FRAMING_STATE,
  INITIAL_LIGHTING_STATE,
  applyLightingAndEdgeLiftToRgba,
  clampFraming,
  computeEffectiveCropDpi,
  hasLightingAdjustments,
} from './passport-render.ts';

describe('passport framing and effective 300 DPI warning', () => {
  const usDims = resolvePhotoDimensions(getPassportPresetById('us-passport')); // 600x600 (2x2 in)

  it('reports >= 300 DPI for high-res portrait and flags low resolution when source is too small or over-zoomed', () => {
    const crisp = computeEffectiveCropDpi(1200, 1600, usDims, INITIAL_FRAMING_STATE);
    expect(crisp.effectiveDpi).toBe(600);
    expect(crisp.isLowResolution).toBe(false);

    const small = computeEffectiveCropDpi(400, 400, usDims, INITIAL_FRAMING_STATE);
    expect(small.effectiveDpi).toBe(200);
    expect(small.isLowResolution).toBe(true);

    // Zooming 2.5x into a 1200x1600 image drops effective source coverage from 1200 px to 480 px (240 DPI)
    const zoomed = computeEffectiveCropDpi(1200, 1600, usDims, {
      ...INITIAL_FRAMING_STATE,
      zoom: 2.5,
    });
    expect(zoomed.effectiveDpi).toBe(240);
    expect(zoomed.isLowResolution).toBe(true);
  });

  it('accounts for 90-degree quarter-turn rotation when computing effective DPI', () => {
    const euDims = resolvePhotoDimensions(getPassportPresetById('eu-schengen')); // 413x531 (35x45 mm)
    // Landscape 1200x500 rotated 90° becomes 500x1200 portrait -> covers 413x531 comfortably
    const unrotated = computeEffectiveCropDpi(1200, 500, euDims, INITIAL_FRAMING_STATE);
    const rotated = computeEffectiveCropDpi(1200, 500, euDims, {
      ...INITIAL_FRAMING_STATE,
      quarterTurns: 90,
    });
    expect(unrotated.isLowResolution).toBe(true);
    expect(rotated.isLowResolution).toBe(false);
  });

  it('clamps framing zoom, tilt (+-10 deg), and pan bounds', () => {
    const clamped = clampFraming({
      panX: 5,
      panY: -5,
      zoom: 12,
      quarterTurns: 90,
      tiltDegrees: 22,
    });
    expect(clamped.zoom).toBe(4);
    expect(clamped.tiltDegrees).toBe(10);
    expect(clamped.panX).toBe(1.5);
    expect(clamped.panY).toBe(-1.5);
    expect(clamped.quarterTurns).toBe(90);

    const lowClamped = clampFraming({
      panX: 0,
      panY: 0,
      zoom: 0.1,
      quarterTurns: 0,
      tiltDegrees: -19,
    });
    expect(lowClamped.zoom).toBe(0.5);
    expect(lowClamped.tiltDegrees).toBe(-10);
  });
});

describe('subtle lighting, white-balance, and edge-vignette lift', () => {
  it('leaves pixels unchanged when all adjustments are zero', () => {
    expect(hasLightingAdjustments(INITIAL_LIGHTING_STATE)).toBe(false);
    const pixels = new Uint8ClampedArray([120, 140, 160, 255, 200, 210, 220, 255]);
    const copy = new Uint8ClampedArray(pixels);
    applyLightingAndEdgeLiftToRgba(copy, 2, 1, INITIAL_LIGHTING_STATE);
    expect(copy).toEqual(pixels);
  });

  it('applies brightness, warmth, and radial edge lift that spares the center face region', () => {
    const w = 11;
    const h = 11;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 200;
      rgba[i * 4 + 1] = 200;
      rgba[i * 4 + 2] = 200;
      rgba[i * 4 + 3] = 255;
    }

    // Apply edge lift only -> corner pixel lifts towards white, center pixel stays at 200
    const lifted = new Uint8ClampedArray(rgba);
    applyLightingAndEdgeLiftToRgba(lifted, w, h, {
      ...INITIAL_LIGHTING_STATE,
      edgeLift: 25,
    });
    const cornerIdx = 0;
    const centerIdx = (5 * w + 5) * 4;
    expect(lifted[cornerIdx]).toBeGreaterThan(205);
    expect(lifted[centerIdx]).toBe(200);

    // Apply brightness -> uniformly raises RGB across center and corners
    const brightened = new Uint8ClampedArray(rgba);
    applyLightingAndEdgeLiftToRgba(brightened, w, h, {
      ...INITIAL_LIGHTING_STATE,
      brightness: 15,
    });
    expect(brightened[centerIdx]).toBeGreaterThan(200);
    expect(brightened[centerIdx + 1]).toBe(brightened[centerIdx]);
    expect(brightened[cornerIdx]).toBe(brightened[centerIdx]);

    // Apply warmth -> red increases, blue decreases
    const warmed = new Uint8ClampedArray(rgba);
    applyLightingAndEdgeLiftToRgba(warmed, w, h, {
      ...INITIAL_LIGHTING_STATE,
      warmth: 20,
    });
    expect(warmed[centerIdx]).toBeGreaterThan(200);
    expect(warmed[centerIdx + 2]).toBeLessThan(200);
  });
});
