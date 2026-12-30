import { describe, expect, it } from 'vite-plus/test';
import {
  PASSPORT_DPI,
  PASSPORT_PRESETS,
  PRINT_SHEETS,
  computeSheetTiling,
  getPassportPresetById,
  getPrintSheetById,
  inchesToPixels,
  mmToPixels,
  resolvePhotoDimensions,
  type SheetTileRect,
} from './passport-presets.ts';

function assertTilesValidAndNonOverlapping(
  tiles: readonly SheetTileRect[],
  sheetWidthPx: number,
  sheetHeightPx: number,
): void {
  for (let i = 0; i < tiles.length; i++) {
    const a = tiles[i];
    if (!a) continue;
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.y).toBeGreaterThanOrEqual(0);
    expect(a.width).toBeGreaterThan(0);
    expect(a.height).toBeGreaterThan(0);
    expect(a.x + a.width).toBeLessThanOrEqual(sheetWidthPx);
    expect(a.y + a.height).toBeLessThanOrEqual(sheetHeightPx);

    for (let j = i + 1; j < tiles.length; j++) {
      const b = tiles[j];
      if (!b) continue;
      const separated =
        a.x + a.width <= b.x ||
        b.x + b.width <= a.x ||
        a.y + a.height <= b.y ||
        b.y + b.height <= a.y;
      expect(separated).toBe(true);
    }
  }
}

describe('passport country presets and 300 DPI calculations', () => {
  it('converts millimeters and inches to exact 300 DPI pixel dimensions', () => {
    expect(PASSPORT_DPI).toBe(300);
    expect(inchesToPixels(2)).toBe(600);
    expect(inchesToPixels(4)).toBe(1200);
    expect(inchesToPixels(6)).toBe(1800);

    expect(mmToPixels(35)).toBe(413);
    expect(mmToPixels(45)).toBe(531);
    expect(mmToPixels(50)).toBe(591);
    expect(mmToPixels(70)).toBe(827);
    expect(mmToPixels(33)).toBe(390);
    expect(mmToPixels(48)).toBe(567);
    expect(mmToPixels(100)).toBe(1181);
    expect(mmToPixels(150)).toBe(1772);
    expect(mmToPixels(210)).toBe(2480);
    expect(mmToPixels(297)).toBe(3508);
  });

  it('defines official country presets with exact 300 DPI pixel dimensions and biometric bands', () => {
    const us = getPassportPresetById('us-passport');
    expect(resolvePhotoDimensions(us)).toEqual({
      widthPx: 600,
      heightPx: 600,
      widthMm: 50.8,
      heightMm: 50.8,
      widthIn: 2,
      heightIn: 2,
    });
    expect(us.biometrics.headMinRatio).toBeCloseTo(0.5, 2);
    expect(us.biometrics.headMaxRatio).toBeCloseTo(0.69, 2);
    expect(us.biometrics.eyeFromBottomMinRatio).toBeCloseTo(0.56, 2);
    expect(us.biometrics.eyeFromBottomMaxRatio).toBeCloseTo(0.69, 2);
    expect(us.defaultPortalTargetKb).toBe(240);

    const eu = getPassportPresetById('eu-schengen');
    expect(resolvePhotoDimensions(eu)).toMatchObject({ widthPx: 413, heightPx: 531 });
    expect(eu.biometrics.headMinRatio).toBeCloseTo(0.7, 2);
    expect(eu.biometrics.headMaxRatio).toBeCloseTo(0.8, 2);

    const ca = getPassportPresetById('canada-passport');
    expect(resolvePhotoDimensions(ca)).toMatchObject({ widthPx: 591, heightPx: 827 });
    // Canada head height: 31–36 mm of 70 mm
    expect(ca.biometrics.headMinRatio * 70).toBeCloseTo(31, 1);
    expect(ca.biometrics.headMaxRatio * 70).toBeCloseTo(36, 1);

    const in2x2 = getPassportPresetById('india-visa-2x2');
    expect(resolvePhotoDimensions(in2x2)).toMatchObject({ widthPx: 600, heightPx: 600 });

    const in35 = getPassportPresetById('india-oci-35x45');
    expect(resolvePhotoDimensions(in35)).toMatchObject({ widthPx: 413, heightPx: 531 });

    const jp = getPassportPresetById('japan-passport');
    expect(resolvePhotoDimensions(jp)).toMatchObject({ widthPx: 413, heightPx: 531 });

    const cn = getPassportPresetById('china-visa');
    expect(resolvePhotoDimensions(cn)).toMatchObject({ widthPx: 390, heightPx: 567 });

    // Includes custom preset
    expect(PASSPORT_PRESETS.some((p) => p.id === 'custom')).toBe(true);
  });

  it('resolves custom mm and inch photo dimensions accurately at 300 DPI', () => {
    const custom = getPassportPresetById('custom');
    expect(resolvePhotoDimensions(custom, { unit: 'mm', width: 40, height: 50 })).toMatchObject({
      widthPx: 472,
      heightPx: 591,
      widthMm: 40,
      heightMm: 50,
    });
    expect(resolvePhotoDimensions(custom, { unit: 'in', width: 1.5, height: 2 })).toMatchObject({
      widthPx: 450,
      heightPx: 600,
      widthIn: 1.5,
      heightIn: 2,
    });
  });

  it('defines 4x6 in, 10x15 cm, and A4 print sheets at exact 300 DPI dimensions', () => {
    expect(PRINT_SHEETS.map((s) => s.id)).toEqual(['4x6', '10x15cm', 'a4']);
    expect(getPrintSheetById('4x6')).toMatchObject({ widthPx: 1200, heightPx: 1800 });
    expect(getPrintSheetById('10x15cm')).toMatchObject({ widthPx: 1181, heightPx: 1772 });
    expect(getPrintSheetById('a4')).toMatchObject({ widthPx: 2480, heightPx: 3508 });
  });
});

describe('print sheet tiling geometry', () => {
  it('tiles exactly 6 US 2x2" photos onto a 4x6" sheet with non-overlapping bounds', () => {
    const usDims = resolvePhotoDimensions(getPassportPresetById('us-passport'));
    const sheet = getPrintSheetById('4x6');
    const layout = computeSheetTiling(usDims, sheet, { includeGap: true });

    expect(layout.count).toBe(6);
    expect(layout.columns).toBe(2);
    expect(layout.rows).toBe(3);
    expect(layout.tiles).toHaveLength(6);
    assertTilesValidAndNonOverlapping(layout.tiles, sheet.widthPx, sheet.heightPx);
  });

  it('tiles exactly 8 EU 35x45 mm photos onto a 10x15 cm sheet with non-overlapping bounds and subtle gap', () => {
    const euDims = resolvePhotoDimensions(getPassportPresetById('eu-schengen'));
    const sheet = getPrintSheetById('10x15cm');
    const layout = computeSheetTiling(euDims, sheet, { includeGap: true });

    expect(layout.count).toBe(8);
    expect(layout.rotatedTiles).toBe(true);
    expect(layout.gapPx).toBeGreaterThan(0);
    expect(layout.tiles).toHaveLength(8);
    assertTilesValidAndNonOverlapping(layout.tiles, sheet.widthPx, sheet.heightPx);
  });

  it('tiles 4 Canada 50x70 mm photos onto 4x6" and 36 EU 35x45 mm photos onto A4 without overlap', () => {
    const caDims = resolvePhotoDimensions(getPassportPresetById('canada-passport'));
    const sheet4x6 = getPrintSheetById('4x6');
    const caLayout = computeSheetTiling(caDims, sheet4x6, { includeGap: true });
    expect(caLayout.count).toBe(4);
    assertTilesValidAndNonOverlapping(caLayout.tiles, sheet4x6.widthPx, sheet4x6.heightPx);

    const euDims = resolvePhotoDimensions(getPassportPresetById('eu-schengen'));
    const sheetA4 = getPrintSheetById('a4');
    const a4Layout = computeSheetTiling(euDims, sheetA4, { includeGap: true });
    // 210 / 35 = 6 columns, floor(297 / 45) = 6 rows -> 36 upright tiles
    expect(a4Layout.count).toBe(36);
    assertTilesValidAndNonOverlapping(a4Layout.tiles, sheetA4.widthPx, sheetA4.heightPx);
  });

  it('handles photos larger than the sheet without producing out-of-bounds tiles', () => {
    const oversized = {
      widthPx: 2000,
      heightPx: 2000,
      widthMm: 169.3,
      heightMm: 169.3,
      widthIn: 6.67,
      heightIn: 6.67,
    };
    const sheet = getPrintSheetById('4x6');
    const layout = computeSheetTiling(oversized, sheet, { includeGap: true });
    expect(layout.count).toBe(0);
    expect(layout.tiles).toEqual([]);
  });
});
