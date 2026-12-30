export const PASSPORT_DPI = 300;
export const MM_PER_INCH = 25.4;
export const DEFAULT_TILE_GAP_PX = 12; // ~1 mm at 300 DPI

export type PhysicalUnit = 'mm' | 'in';

export type PassportPresetId =
  | 'us-passport'
  | 'eu-schengen'
  | 'canada-passport'
  | 'india-visa-2x2'
  | 'india-oci-35x45'
  | 'japan-passport'
  | 'china-visa'
  | 'custom';

export type PrintSheetId = '4x6' | '10x15cm' | 'a4';

export interface BiometricGuides {
  /** Minimum fraction of photo height from crown of head to bottom of chin (0..1). */
  readonly headMinRatio: number;
  /** Maximum fraction of photo height from crown of head to bottom of chin (0..1). */
  readonly headMaxRatio: number;
  /** Minimum fraction of photo height from bottom edge up to eye line (0..1). */
  readonly eyeFromBottomMinRatio: number;
  /** Maximum fraction of photo height from bottom edge up to eye line (0..1). */
  readonly eyeFromBottomMaxRatio: number;
  /** Top-of-head minimum clearance from top edge of frame (0..1). */
  readonly topMarginRatio: number;
  /** Short human-readable summary shown in the inspector. */
  readonly note: string;
}

export interface PassportPreset {
  readonly id: PassportPresetId;
  readonly label: string;
  readonly shortLabel: string;
  readonly unit: PhysicalUnit;
  readonly width: number;
  readonly height: number;
  readonly biometrics: BiometricGuides;
  readonly defaultPortalTargetKb: number | null;
}

export interface CustomPhotoSpec {
  readonly unit: PhysicalUnit;
  readonly width: number;
  readonly height: number;
}

export interface ResolvedPhotoDimensions {
  readonly widthPx: number;
  readonly heightPx: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly widthIn: number;
  readonly heightIn: number;
}

export interface PrintSheetSpec {
  readonly id: PrintSheetId;
  readonly label: string;
  readonly widthIn: number;
  readonly heightIn: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface SheetTileRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SheetTilingLayout {
  readonly sheet: PrintSheetSpec;
  readonly columns: number;
  readonly rows: number;
  readonly count: number;
  readonly rotatedTiles: boolean;
  readonly tileWidthPx: number;
  readonly tileHeightPx: number;
  readonly gapPx: number;
  readonly tiles: readonly SheetTileRect[];
}

export function mmToPixels(mm: number, dpi = PASSPORT_DPI): number {
  return Math.max(1, Math.round((mm / MM_PER_INCH) * dpi));
}

export function inchesToPixels(inches: number, dpi = PASSPORT_DPI): number {
  return Math.max(1, Math.round(inches * dpi));
}

export const PASSPORT_PRESETS: readonly PassportPreset[] = [
  {
    id: 'us-passport',
    label: 'US Passport / Visa (2×2 in)',
    shortLabel: 'US 2×2 in',
    unit: 'in',
    width: 2,
    height: 2,
    biometrics: {
      headMinRatio: 0.5,
      headMaxRatio: 0.69,
      eyeFromBottomMinRatio: 0.56,
      eyeFromBottomMaxRatio: 0.69,
      topMarginRatio: 0.08,
      note: 'Head 50–69% · Eyes 56–69% from bottom',
    },
    defaultPortalTargetKb: 240,
  },
  {
    id: 'eu-schengen',
    label: 'UK / EU / Schengen / AU / NZ / SG (35×45 mm)',
    shortLabel: 'UK/EU 35×45 mm',
    unit: 'mm',
    width: 35,
    height: 45,
    biometrics: {
      headMinRatio: 0.7,
      headMaxRatio: 0.8,
      eyeFromBottomMinRatio: 0.56,
      eyeFromBottomMaxRatio: 0.69,
      topMarginRatio: 0.07,
      note: 'Head 70–80% (32–36 mm) · Plain light wall',
    },
    defaultPortalTargetKb: 500,
  },
  {
    id: 'canada-passport',
    label: 'Canada Passport (50×70 mm)',
    shortLabel: 'Canada 50×70 mm',
    unit: 'mm',
    width: 50,
    height: 70,
    biometrics: {
      headMinRatio: 31 / 70,
      headMaxRatio: 36 / 70,
      eyeFromBottomMinRatio: 0.52,
      eyeFromBottomMaxRatio: 0.64,
      topMarginRatio: 0.14,
      note: 'Head 31–36 mm · Centered full shoulders',
    },
    defaultPortalTargetKb: null,
  },
  {
    id: 'india-visa-2x2',
    label: 'India Visa / OCI (2×2 in)',
    shortLabel: 'India 2×2 in',
    unit: 'in',
    width: 2,
    height: 2,
    biometrics: {
      headMinRatio: 0.5,
      headMaxRatio: 0.69,
      eyeFromBottomMinRatio: 0.56,
      eyeFromBottomMaxRatio: 0.69,
      topMarginRatio: 0.08,
      note: 'Head 50–69% · Plain white background',
    },
    defaultPortalTargetKb: 240,
  },
  {
    id: 'india-oci-35x45',
    label: 'India Passport / OCI (35×45 mm)',
    shortLabel: 'India 35×45 mm',
    unit: 'mm',
    width: 35,
    height: 45,
    biometrics: {
      headMinRatio: 0.7,
      headMaxRatio: 0.8,
      eyeFromBottomMinRatio: 0.56,
      eyeFromBottomMaxRatio: 0.69,
      topMarginRatio: 0.07,
      note: 'Head 70–80% · Even frontal lighting',
    },
    defaultPortalTargetKb: 500,
  },
  {
    id: 'japan-passport',
    label: 'Japan Passport (35×45 mm)',
    shortLabel: 'Japan 35×45 mm',
    unit: 'mm',
    width: 35,
    height: 45,
    biometrics: {
      headMinRatio: 32 / 45,
      headMaxRatio: 36 / 45,
      eyeFromBottomMinRatio: 0.56,
      eyeFromBottomMaxRatio: 0.68,
      topMarginRatio: 0.09,
      note: 'Head 32–36 mm · Top margin ~4 mm',
    },
    defaultPortalTargetKb: null,
  },
  {
    id: 'china-visa',
    label: 'China Visa / Passport (33×48 mm)',
    shortLabel: 'China 33×48 mm',
    unit: 'mm',
    width: 33,
    height: 48,
    biometrics: {
      headMinRatio: 28 / 48,
      headMaxRatio: 33 / 48,
      eyeFromBottomMinRatio: 0.54,
      eyeFromBottomMaxRatio: 0.66,
      topMarginRatio: 0.08,
      note: 'Head 28–33 mm · White background',
    },
    defaultPortalTargetKb: 240,
  },
  {
    id: 'custom',
    label: 'Custom size (mm / in)',
    shortLabel: 'Custom',
    unit: 'mm',
    width: 35,
    height: 45,
    biometrics: {
      headMinRatio: 0.6,
      headMaxRatio: 0.75,
      eyeFromBottomMinRatio: 0.55,
      eyeFromBottomMaxRatio: 0.68,
      topMarginRatio: 0.08,
      note: 'Custom 300 DPI biometric dimensions',
    },
    defaultPortalTargetKb: null,
  },
];

export const PRINT_SHEETS: readonly PrintSheetSpec[] = [
  {
    id: '4x6',
    label: '4×6 in',
    widthIn: 4,
    heightIn: 6,
    widthMm: 4 * MM_PER_INCH,
    heightMm: 6 * MM_PER_INCH,
    widthPx: inchesToPixels(4),
    heightPx: inchesToPixels(6),
  },
  {
    id: '10x15cm',
    label: '10×15 cm',
    widthIn: 100 / MM_PER_INCH,
    heightIn: 150 / MM_PER_INCH,
    widthMm: 100,
    heightMm: 150,
    widthPx: mmToPixels(100),
    heightPx: mmToPixels(150),
  },
  {
    id: 'a4',
    label: 'A4',
    widthIn: 210 / MM_PER_INCH,
    heightIn: 297 / MM_PER_INCH,
    widthMm: 210,
    heightMm: 297,
    widthPx: mmToPixels(210),
    heightPx: mmToPixels(297),
  },
];

export function getPassportPresetById(id: PassportPresetId): PassportPreset {
  const found = PASSPORT_PRESETS.find((preset) => preset.id === id);
  if (!found) {
    throw new Error(`Unknown passport preset: ${id}`);
  }
  return found;
}

export function getPrintSheetById(id: PrintSheetId): PrintSheetSpec {
  const found = PRINT_SHEETS.find((sheet) => sheet.id === id);
  if (!found) {
    throw new Error(`Unknown print sheet: ${id}`);
  }
  return found;
}

function clampCustomDimension(value: number, unit: PhysicalUnit): number {
  const min = unit === 'mm' ? 10 : 0.4;
  const max = unit === 'mm' ? 150 : 6;
  if (!Number.isFinite(value)) return unit === 'mm' ? 35 : 2;
  return Math.min(max, Math.max(min, value));
}

export function resolvePhotoDimensions(
  preset: PassportPreset,
  custom?: CustomPhotoSpec,
): ResolvedPhotoDimensions {
  const useCustom = preset.id === 'custom' && custom !== undefined;
  const unit = useCustom ? custom.unit : preset.unit;
  const rawW = useCustom ? clampCustomDimension(custom.width, unit) : preset.width;
  const rawH = useCustom ? clampCustomDimension(custom.height, unit) : preset.height;

  if (unit === 'in') {
    return {
      widthPx: inchesToPixels(rawW),
      heightPx: inchesToPixels(rawH),
      widthIn: rawW,
      heightIn: rawH,
      widthMm: Number((rawW * MM_PER_INCH).toFixed(2)),
      heightMm: Number((rawH * MM_PER_INCH).toFixed(2)),
    };
  }

  return {
    widthPx: mmToPixels(rawW),
    heightPx: mmToPixels(rawH),
    widthMm: rawW,
    heightMm: rawH,
    widthIn: rawW / MM_PER_INCH,
    heightIn: rawH / MM_PER_INCH,
  };
}

export interface ComputeSheetTilingOptions {
  /** Include a subtle cut-spacing gap (~1 mm) whenever it fits without reducing tile count. */
  readonly includeGap?: boolean;
  /** Desired gap in pixels at 300 DPI (defaults to 12 px / ~1 mm). */
  readonly desiredGapPx?: number;
}

function evaluateOrientation(
  tileW: number,
  tileH: number,
  sheetW: number,
  sheetH: number,
  desiredGap: number,
  rotatedTiles: boolean,
): {
  readonly columns: number;
  readonly rows: number;
  readonly count: number;
  readonly gapPx: number;
  readonly tileW: number;
  readonly tileH: number;
  readonly rotatedTiles: boolean;
} {
  const columns = Math.floor(sheetW / tileW);
  const rows = Math.floor(sheetH / tileH);
  const count = columns * rows;
  if (count <= 0) {
    return { columns: 0, rows: 0, count: 0, gapPx: 0, tileW, tileH, rotatedTiles };
  }

  // Apply the requested gap only if it keeps the exact same maximum tile count within sheet bounds
  let gapPx = 0;
  if (desiredGap > 0) {
    const spareW = sheetW - columns * tileW;
    const spareH = sheetH - rows * tileH;
    const maxGapX = columns > 1 ? Math.floor(spareW / (columns - 1)) : desiredGap;
    const maxGapY = rows > 1 ? Math.floor(spareH / (rows - 1)) : desiredGap;
    gapPx = Math.max(0, Math.min(desiredGap, maxGapX, maxGapY));
  }

  return { columns, rows, count, gapPx, tileW, tileH, rotatedTiles };
}

/**
 * Computes the maximum-count centered print sheet tiling layout at 300 DPI,
 * automatically testing both upright and 90°-rotated tile orientations so
 * e.g. 8× 35×45 mm photos fit cleanly on 10×15 cm and 6× US 2×2" fit on 4×6".
 */
export function computeSheetTiling(
  photo: ResolvedPhotoDimensions,
  sheet: PrintSheetSpec,
  options: ComputeSheetTilingOptions = {},
): SheetTilingLayout {
  const desiredGap =
    options.includeGap === false ? 0 : (options.desiredGapPx ?? DEFAULT_TILE_GAP_PX);
  const upright = evaluateOrientation(
    photo.widthPx,
    photo.heightPx,
    sheet.widthPx,
    sheet.heightPx,
    desiredGap,
    false,
  );
  const rotated =
    photo.widthPx === photo.heightPx
      ? upright
      : evaluateOrientation(
          photo.heightPx,
          photo.widthPx,
          sheet.widthPx,
          sheet.heightPx,
          desiredGap,
          true,
        );

  // Pick the orientation with the higher tile count (tie-breaker: upright, then larger gap)
  const best =
    rotated.count > upright.count ||
    (rotated.count === upright.count && rotated.gapPx > upright.gapPx)
      ? rotated
      : upright;

  if (best.count === 0) {
    return {
      sheet,
      columns: 0,
      rows: 0,
      count: 0,
      rotatedTiles: false,
      tileWidthPx: photo.widthPx,
      tileHeightPx: photo.heightPx,
      gapPx: 0,
      tiles: [],
    };
  }

  const gridW = best.columns * best.tileW + Math.max(0, best.columns - 1) * best.gapPx;
  const gridH = best.rows * best.tileH + Math.max(0, best.rows - 1) * best.gapPx;
  const originX = Math.floor((sheet.widthPx - gridW) / 2);
  const originY = Math.floor((sheet.heightPx - gridH) / 2);

  const tiles: SheetTileRect[] = [];
  for (let row = 0; row < best.rows; row++) {
    for (let col = 0; col < best.columns; col++) {
      tiles.push({
        x: originX + col * (best.tileW + best.gapPx),
        y: originY + row * (best.tileH + best.gapPx),
        width: best.tileW,
        height: best.tileH,
      });
    }
  }

  return {
    sheet,
    columns: best.columns,
    rows: best.rows,
    count: best.count,
    rotatedTiles: best.rotatedTiles,
    tileWidthPx: best.tileW,
    tileHeightPx: best.tileH,
    gapPx: best.gapPx,
    tiles,
  };
}
