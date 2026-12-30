import { describe, expect, it } from 'vite-plus/test';
import {
  computeOcrWorkingDimensions,
  normalizeCropBox,
  preprocessRgbaForOcr,
} from './image-preprocess.ts';

describe('preprocessRgbaForOcr', () => {
  it('converts dim low-contrast color pixels to stretched high-contrast grayscale RGBA', () => {
    // 20 dim pixels: half dark-ish ink (rgb 70,75,80) and half grey paper (rgb 150,155,145)
    const pixelCount = 20;
    const input = new Uint8ClampedArray(pixelCount * 4);
    for (let i = 0; i < pixelCount; i++) {
      const offset = i * 4;
      if (i < 10) {
        input[offset] = 70;
        input[offset + 1] = 75;
        input[offset + 2] = 80;
        input[offset + 3] = 255;
      } else {
        input[offset] = 150;
        input[offset + 1] = 155;
        input[offset + 2] = 145;
        input[offset + 3] = 255;
      }
    }

    const out = preprocessRgbaForOcr(input, 5, 4, { grayscaleContrast: true });
    expect(out).not.toBe(input);

    // Every pixel must be pure grayscale with full alpha
    for (let i = 0; i < pixelCount; i++) {
      const offset = i * 4;
      expect(out[offset]).toBe(out[offset + 1]);
      expect(out[offset + 1]).toBe(out[offset + 2]);
      expect(out[offset + 3]).toBe(255);
    }

    // Contrast stretched: dark pixels pulled near 0, light paper pulled near 255
    expect(out[0]).toBeLessThanOrEqual(20);
    expect(out[10 * 4]).toBeGreaterThanOrEqual(235);
  });

  it('composites transparent pixels onto white background whether grayscaleContrast is on or off', () => {
    // Pixel 0: fully transparent black; Pixel 1: opaque black; Pixel 2: 50% black
    const input = new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 128]);
    for (const grayscaleContrast of [false, true]) {
      const out = preprocessRgbaForOcr(input, 3, 1, { grayscaleContrast });
      expect(Array.from(out.slice(0, 4))).toEqual([255, 255, 255, 255]);
      expect(Array.from(out.slice(4, 8))).toEqual([0, 0, 0, 255]);
      expect(out[8]).toBeGreaterThanOrEqual(126);
      expect(out[8]).toBeLessThanOrEqual(129);
      expect(out[11]).toBe(255);
    }
  });

  it('handles flat single-color images without NaN or division by zero', () => {
    const flat = new Uint8ClampedArray([120, 120, 120, 255, 120, 120, 120, 255]);
    const out = preprocessRgbaForOcr(flat, 2, 1, { grayscaleContrast: true });
    expect(Array.from(out)).toEqual([120, 120, 120, 255, 120, 120, 120, 255]);
  });
});

describe('computeOcrWorkingDimensions', () => {
  it('clamps mobile working canvas to <= 4096 px max edge and <= 16 MP', () => {
    const mobileTall = computeOcrWorkingDimensions(6000, 3000, true);
    expect(Math.max(mobileTall.width, mobileTall.height)).toBeLessThanOrEqual(4096);
    expect(mobileTall.width * mobileTall.height).toBeLessThanOrEqual(16_777_216);
    expect(mobileTall.wasClamped).toBe(true);

    const mobileOk = computeOcrWorkingDimensions(2400, 1600, true);
    expect(mobileOk).toEqual({ width: 2400, height: 1600, scale: 1, wasClamped: false });
  });

  it('keeps normal desktop dimensions unscaled and clamps extreme images', () => {
    const desktopOk = computeOcrWorkingDimensions(4800, 3200, false);
    expect(desktopOk).toEqual({ width: 4800, height: 3200, scale: 1, wasClamped: false });

    const desktopHuge = computeOcrWorkingDimensions(10000, 6000, false);
    expect(desktopHuge.width * desktopHuge.height).toBeLessThanOrEqual(40_000_000);
    expect(desktopHuge.wasClamped).toBe(true);
  });
});

describe('normalizeCropBox', () => {
  it('clamps coordinates to [0, 1] and rejects degenerate tiny boxes', () => {
    expect(normalizeCropBox(null)).toBeNull();
    expect(normalizeCropBox({ x: 0.2, y: 0.2, width: 0.005, height: 0.4 })).toBeNull();
    expect(normalizeCropBox({ x: -0.1, y: 0.2, width: 0.7, height: 0.9 })).toEqual({
      x: 0,
      y: 0.2,
      width: 0.6,
      height: 0.8,
    });
  });
});
