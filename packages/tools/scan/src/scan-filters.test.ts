import { describe, expect, it } from 'vite-plus/test';
import { applyScanFilter } from './scan-filters.ts';

function makeShadowedDocumentRgba(width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const t = x / Math.max(1, width - 1);
      const paperLuma = Math.round(95 + t * 140);

      const isLeftInk = x >= 24 && x <= 32 && y >= 25 && y <= 55;
      const isRightInk = x >= width - 33 && x <= width - 25 && y >= 25 && y <= 55;
      const val = isLeftInk || isRightInk ? Math.max(10, paperLuma - 65) : paperLuma;

      rgba[idx] = val;
      rgba[idx + 1] = val;
      rgba[idx + 2] = val;
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

describe('adaptive scan cleanup filters', () => {
  it('Document B&W removes an uneven illumination gradient and binarizes ink vs paper cleanly on both shadow and lit sides', () => {
    const w = 160;
    const h = 80;
    const src = makeShadowedDocumentRgba(w, h);

    const bw = applyScanFilter(src, w, h, 'bw');
    expect(bw.length).toBe(src.length);

    const pixelLuma = (x: number, y: number) => bw[(y * w + x) * 4] ?? -1;

    expect(pixelLuma(10, 40)).toBe(255);
    expect(pixelLuma(50, 40)).toBe(255);
    expect(pixelLuma(w - 10, 40)).toBe(255);

    expect(pixelLuma(28, 40)).toBe(0);
    expect(pixelLuma(w - 29, 40)).toBe(0);

    for (let i = 0; i < bw.length; i += 4) {
      const r = bw[i];
      expect(r === 0 || r === 255).toBe(true);
      expect(bw[i + 1]).toBe(r);
      expect(bw[i + 2]).toBe(r);
      expect(bw[i + 3]).toBe(255);
    }
  });

  it('Clean Grayscale flattens background shadows while keeping faint ink readable', () => {
    const w = 160;
    const h = 80;
    const src = makeShadowedDocumentRgba(w, h);

    const gray = applyScanFilter(src, w, h, 'grayscale');
    const get = (x: number, y: number) => gray[(y * w + x) * 4] ?? -1;

    expect(get(10, 40)).toBeGreaterThanOrEqual(220);
    expect(get(w - 10, 40)).toBeGreaterThanOrEqual(230);

    expect(get(28, 40)).toBeLessThan(120);
    expect(get(w - 29, 40)).toBeLessThan(120);

    const idx = (40 * w + 28) * 4;
    expect(gray[idx]).toBe(gray[idx + 1]);
    expect(gray[idx + 1]).toBe(gray[idx + 2]);
  });

  it('Enhanced Color lifts paper shadows while preserving colored ink stamps', () => {
    const w = 120;
    const h = 80;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const isStamp = x >= 48 && x <= 72 && y >= 28 && y <= 52;
        if (isStamp) {
          src[idx] = 35;
          src[idx + 1] = 70;
          src[idx + 2] = 175;
        } else {
          src[idx] = 140;
          src[idx + 1] = 132;
          src[idx + 2] = 120;
        }
        src[idx + 3] = 255;
      }
    }

    const enhanced = applyScanFilter(src, w, h, 'color');
    const bgIdx = (10 * w + 10) * 4;
    expect(enhanced[bgIdx] ?? 0).toBeGreaterThan(210);
    expect(enhanced[bgIdx + 1] ?? 0).toBeGreaterThan(210);
    expect(enhanced[bgIdx + 2] ?? 0).toBeGreaterThan(210);

    const stampIdx = (40 * w + 60) * 4;
    expect((enhanced[stampIdx + 2] ?? 0) - (enhanced[stampIdx] ?? 0)).toBeGreaterThan(80);
  });

  it('Original mode returns an unaltered opaque copy of the input RGBA buffer', () => {
    const src = new Uint8ClampedArray([12, 34, 56, 200, 200, 150, 100, 255]);
    const out = applyScanFilter(src, 2, 1, 'original');
    expect(out).not.toBe(src);
    expect(Array.from(out)).toEqual([12, 34, 56, 255, 200, 150, 100, 255]);
  });
});
