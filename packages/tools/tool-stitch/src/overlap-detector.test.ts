import { describe, expect, it } from 'vite-plus/test';
import { detectVerticalOverlapRgba, type OverlapStripInput } from './overlap-detector.ts';

function makePatternStrip(width: number, height: number, rowOffset: number): OverlapStripInput {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const globalY = y + rowOffset;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      // Rich non-periodic visual pattern simulating text/UI lines
      const band = Math.floor(globalY / 7);
      const r = (band * 53 + x * 7 + globalY * 3) % 251;
      const g = (band * 97 + x * 11 + (globalY % 13) * 19) % 251;
      const b = (band * 31 + x * 5 + Math.floor(globalY / 3) * 29) % 251;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }
  return { rgba, width, height };
}

function makeSolidStrip(width: number, height: number, value: number): OverlapStripInput {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = value;
    rgba[i + 1] = value;
    rgba[i + 2] = value;
    rgba[i + 3] = 255;
  }
  return { rgba, width, height };
}

describe('vertical scroll overlap detector', () => {
  it('detects exact overlapping scroll rows between consecutive screenshots', () => {
    // Upper covers global rows 0..119; lower covers global rows 85..204 -> 35px overlap
    const upper = makePatternStrip(64, 120, 0);
    const lower = makePatternStrip(64, 120, 85);

    const match = detectVerticalOverlapRgba(upper, lower);
    expect(match.overlapPx).toBe(35);
    expect(match.confidence).toBeGreaterThan(0.95);
  });

  it('tolerates slight JPEG compression noise in overlapping scroll regions', () => {
    const upper = makePatternStrip(64, 120, 0);
    const lower = makePatternStrip(64, 120, 92); // 28px overlap
    // Add deterministic +/- 2 noise to lower
    for (let i = 0; i < lower.rgba.length; i += 4) {
      lower.rgba[i] = Math.min(255, Math.max(0, (lower.rgba[i] ?? 0) + ((i % 5) - 2)));
      lower.rgba[i + 1] = Math.min(255, Math.max(0, (lower.rgba[i + 1] ?? 0) + ((i % 3) - 1)));
    }

    const match = detectVerticalOverlapRgba(upper, lower);
    expect(match.overlapPx).toBe(28);
    expect(match.confidence).toBeGreaterThan(0.8);
  });

  it('returns 0 overlap when images have no matching scroll region', () => {
    const upper = makePatternStrip(64, 120, 0);
    const lower = makePatternStrip(64, 120, 500);

    const match = detectVerticalOverlapRgba(upper, lower);
    expect(match.overlapPx).toBe(0);
    expect(match.confidence).toBe(0);
  });

  it('rejects flat solid-color bands so white margins never false-match', () => {
    const upper = makeSolidStrip(64, 120, 255);
    const lower = makeSolidStrip(64, 120, 255);

    const match = detectVerticalOverlapRgba(upper, lower);
    expect(match.overlapPx).toBe(0);
    expect(match.confidence).toBe(0);
  });
});
