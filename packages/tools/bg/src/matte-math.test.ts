import { describe, expect, it } from 'vite-plus/test';
import {
  buildCutoutFilename,
  compositeCutoutRgba,
  computeAutoTrimBounds,
  normalizeU2NetOutputToMask,
  parseHexColor,
  preprocessRgbaToU2NetTensor,
  refineAlphaMatte,
  upscaleMaskBilinear,
} from './matte-math.ts';

describe('matte-math', () => {
  it('preprocesses RGBA pixels into CHW ImageNet-normalized float32 tensor', () => {
    // 2x2 solid red image: R=255, G=0, B=0, A=255
    const rgba = new Uint8ClampedArray([
      255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255,
    ]);
    const tensor = preprocessRgbaToU2NetTensor(rgba, 2, 2, 2);
    expect(tensor.length).toBe(3 * 2 * 2);

    const expectedR = (1 - 0.485) / 0.229;
    const expectedG = (0 - 0.456) / 0.224;
    const expectedB = (0 - 0.406) / 0.225;

    expect(tensor[0]).toBeCloseTo(expectedR, 4);
    expect(tensor[3]).toBeCloseTo(expectedR, 4);
    expect(tensor[4]).toBeCloseTo(expectedG, 4);
    expect(tensor[8]).toBeCloseTo(expectedB, 4);
  });

  it('normalizes raw U2-Net float32 output to 0..255 and handles flat constant output safely', () => {
    const raw = new Float32Array([0.1, 0.5, 0.9, 0.1]);
    const mask = normalizeU2NetOutputToMask(raw);
    expect(Array.from(mask)).toEqual([0, 128, 255, 0]);

    // All-zero flat output must not produce NaN
    const flatZero = new Float32Array([0, 0, 0, 0]);
    expect(Array.from(normalizeU2NetOutputToMask(flatZero))).toEqual([0, 0, 0, 0]);

    // All-one flat output stays opaque
    const flatOne = new Float32Array([1, 1, 1, 1]);
    expect(Array.from(normalizeU2NetOutputToMask(flatOne))).toEqual([255, 255, 255, 255]);
  });

  it('bilinearly upscales a low-res mask while preserving spatial endpoints', () => {
    // 2x2 mask: left column 0, right column 255
    const mask = new Uint8ClampedArray([0, 255, 0, 255]);
    const up = upscaleMaskBilinear(mask, 2, 2, 4, 2);
    expect(up.length).toBe(8);
    expect(up[0]).toBe(0);
    expect(up[3]).toBe(255);
    expect(up[1]).toBeGreaterThan(0);
    expect(up[1]).toBeLessThan(up[2] ?? 0);
    expect(up[2]).toBeLessThan(255);
  });

  it('applies threshold and edge feathering monotonically without NaN', () => {
    // 9x1 horizontal ramp from 0 to 255
    const ramp = new Uint8ClampedArray([0, 32, 64, 96, 128, 160, 192, 224, 255]);
    const lowThresh = refineAlphaMatte(ramp, 9, 1, { threshold: 25, feather: 0 });
    const highThresh = refineAlphaMatte(ramp, 9, 1, { threshold: 75, feather: 0 });

    // At index 3 (raw 96 ~ 38%), low threshold keeps foreground while high threshold removes it
    expect(lowThresh[3]).toBeGreaterThan(highThresh[3] ?? 0);

    // Step edge 10x1: left 5 pixels = 0, right 5 pixels = 255
    const step = new Uint8ClampedArray([0, 0, 0, 0, 0, 255, 255, 255, 255, 255]);
    const crisp = refineAlphaMatte(step, 10, 1, { threshold: 50, feather: 0 });
    const feathered = refineAlphaMatte(step, 10, 1, { threshold: 50, feather: 3 });

    expect(crisp[4]).toBe(0);
    expect(crisp[5]).toBe(255);
    // Feathering softens the boundary around pixels 4 and 5
    expect(feathered[4]).toBeGreaterThan(0);
    expect(feathered[4]).toBeLessThan(255);
    expect(feathered[5]).toBeGreaterThan(0);
    expect(feathered[5]).toBeLessThan(255);
  });

  it('computes tight auto-trim bounding box with clamped padding and handles all-transparent masks', () => {
    // 6x5 mask with foreground pixels at (2,1) and (4,3)
    const mask = new Uint8ClampedArray(6 * 5);
    mask[1 * 6 + 2] = 200;
    mask[3 * 6 + 4] = 255;

    const tight = computeAutoTrimBounds(mask, 6, 5, { alphaCutoff: 16, paddingPx: 0 });
    expect(tight).toEqual({ x: 2, y: 1, width: 3, height: 3, isEmpty: false });

    const padded = computeAutoTrimBounds(mask, 6, 5, { alphaCutoff: 16, paddingPx: 4 });
    expect(padded).toEqual({ x: 0, y: 0, width: 6, height: 5, isEmpty: false });

    // All-transparent edge case must not crash or return zero width/height
    const emptyMask = new Uint8ClampedArray(6 * 5);
    const emptyBounds = computeAutoTrimBounds(emptyMask, 6, 5, { alphaCutoff: 16, paddingPx: 8 });
    expect(emptyBounds).toEqual({ x: 0, y: 0, width: 6, height: 5, isEmpty: true });
  });

  it('parses valid 3-digit and 6-digit hex colors and rejects invalid input', () => {
    expect(parseHexColor('#fff')).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHexColor(' #18181B ')).toEqual({ r: 24, g: 24, b: 27 });
    expect(parseHexColor('#00aaff')).toEqual({ r: 0, g: 170, b: 255 });
    expect(parseHexColor('not-a-color')).toBeNull();
    expect(parseHexColor('#12345')).toBeNull();
  });

  it('composites cutouts over transparent and solid backdrops with optional auto-trim crop', () => {
    // 2x1 image: pixel 0 red (alpha 0), pixel 1 blue (alpha 128)
    const src = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]);
    const alpha = new Uint8ClampedArray([0, 128]);

    const transparent = compositeCutoutRgba(src, alpha, 2, 1, {
      backdrop: { kind: 'transparent' },
    });
    expect(transparent.width).toBe(2);
    expect(transparent.height).toBe(1);
    expect(Array.from(transparent.rgba)).toEqual([255, 0, 0, 0, 0, 0, 255, 128]);

    const onWhite = compositeCutoutRgba(src, alpha, 2, 1, {
      backdrop: { kind: 'solid', color: { r: 255, g: 255, b: 255 } },
    });
    // Pixel 0 fully background -> pure white opaque
    expect(Array.from(onWhite.rgba.subarray(0, 4))).toEqual([255, 255, 255, 255]);
    // Pixel 1 ~50% blue over white -> (127, 127, 255, 255)
    expect(onWhite.rgba[4]).toBeGreaterThanOrEqual(126);
    expect(onWhite.rgba[4]).toBeLessThanOrEqual(128);
    expect(onWhite.rgba[6]).toBe(255);
    expect(onWhite.rgba[7]).toBe(255);

    // Trimmed to only pixel 1
    const trimmed = compositeCutoutRgba(src, alpha, 2, 1, {
      backdrop: { kind: 'transparent' },
      trim: { x: 1, y: 0, width: 1, height: 1, isEmpty: false },
    });
    expect(trimmed.width).toBe(1);
    expect(trimmed.height).toBe(1);
    expect(Array.from(trimmed.rgba)).toEqual([0, 0, 255, 128]);
  });

  it('builds sanitized cutout output filenames', () => {
    expect(buildCutoutFilename('portrait.jpg', 'png')).toBe('portrait-cutout.png');
    expect(buildCutoutFilename('my.product.shot.webp', 'jpeg')).toBe('my.product.shot-cutout.jpg');
    expect(buildCutoutFilename('avatar', 'webp')).toBe('avatar-cutout.webp');
  });
});
