import { clampNumber } from '@tools/core';

export const PASSPORT_DPI = 300;
export const MM_PER_INCH = 25.4;
export const DEFAULT_TILE_GAP_PX = 12;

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
  readonly headMinRatio: number;
  readonly headMaxRatio: number;
  readonly eyeFromBottomMinRatio: number;
  readonly eyeFromBottomMaxRatio: number;
  readonly topMarginRatio: number;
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

export interface ComputeSheetTilingOptions {
  readonly includeGap?: boolean;
  readonly desiredGapPx?: number;
}

export const mmToPixels = (mm: number, dpi = PASSPORT_DPI): number =>
  Math.max(1, Math.round((mm / MM_PER_INCH) * dpi));

export const inchesToPixels = (inches: number, dpi = PASSPORT_DPI): number =>
  Math.max(1, Math.round(inches * dpi));

type PresetSpec = readonly [
  meta: readonly [PassportPresetId, string, string],
  dims: readonly [PhysicalUnit, number, number, number | null],
  bio: readonly [number, number, number, number, number, string],
];

const PRESET_SPECS: readonly PresetSpec[] = [
  [
    ['us-passport', 'US Passport / Visa (2×2 in)', 'US 2×2 in'],
    ['in', 2, 2, 240],
    [0.5, 0.69, 0.56, 0.69, 0.08, 'Head 50–69% · Eyes 56–69% from bottom'],
  ],
  [
    ['eu-schengen', 'UK / EU / Schengen / AU / NZ / SG (35×45 mm)', 'UK/EU 35×45 mm'],
    ['mm', 35, 45, 500],
    [0.7, 0.8, 0.56, 0.69, 0.07, 'Head 70–80% (32–36 mm) · Plain light wall'],
  ],
  [
    ['canada-passport', 'Canada Passport (50×70 mm)', 'Canada 50×70 mm'],
    ['mm', 50, 70, null],
    [31 / 70, 36 / 70, 0.52, 0.64, 0.14, 'Head 31–36 mm · Centered full shoulders'],
  ],
  [
    ['india-visa-2x2', 'India Visa / OCI (2×2 in)', 'India 2×2 in'],
    ['in', 2, 2, 240],
    [0.5, 0.69, 0.56, 0.69, 0.08, 'Head 50–69% · Plain white background'],
  ],
  [
    ['india-oci-35x45', 'India Passport / OCI (35×45 mm)', 'India 35×45 mm'],
    ['mm', 35, 45, 500],
    [0.7, 0.8, 0.56, 0.69, 0.07, 'Head 70–80% · Even frontal lighting'],
  ],
  [
    ['japan-passport', 'Japan Passport (35×45 mm)', 'Japan 35×45 mm'],
    ['mm', 35, 45, null],
    [32 / 45, 36 / 45, 0.56, 0.68, 0.09, 'Head 32–36 mm · Top margin ~4 mm'],
  ],
  [
    ['china-visa', 'China Visa / Passport (33×48 mm)', 'China 33×48 mm'],
    ['mm', 33, 48, 240],
    [28 / 48, 33 / 48, 0.54, 0.66, 0.08, 'Head 28–33 mm · White background'],
  ],
  [
    ['custom', 'Custom size (mm / in)', 'Custom'],
    ['mm', 35, 45, null],
    [0.6, 0.75, 0.55, 0.68, 0.08, 'Custom 300 DPI biometric dimensions'],
  ],
];

export const PASSPORT_PRESETS: readonly PassportPreset[] = PRESET_SPECS.map(
  ([[id, label, shortLabel], [unit, width, height, defaultPortalTargetKb], bio]) => ({
    id,
    label,
    shortLabel,
    unit,
    width,
    height,
    biometrics: {
      headMinRatio: bio[0],
      headMaxRatio: bio[1],
      eyeFromBottomMinRatio: bio[2],
      eyeFromBottomMaxRatio: bio[3],
      topMarginRatio: bio[4],
      note: bio[5],
    },
    defaultPortalTargetKb,
  }),
);

function makeSheet(
  id: PrintSheetId,
  label: string,
  unit: PhysicalUnit,
  w: number,
  h: number,
): PrintSheetSpec {
  const isIn = unit === 'in';
  return {
    id,
    label,
    widthIn: isIn ? w : w / MM_PER_INCH,
    heightIn: isIn ? h : h / MM_PER_INCH,
    widthMm: isIn ? w * MM_PER_INCH : w,
    heightMm: isIn ? h * MM_PER_INCH : h,
    widthPx: isIn ? inchesToPixels(w) : mmToPixels(w),
    heightPx: isIn ? inchesToPixels(h) : mmToPixels(h),
  };
}

export const PRINT_SHEETS: readonly PrintSheetSpec[] = [
  makeSheet('4x6', '4×6 in', 'in', 4, 6),
  makeSheet('10x15cm', '10×15 cm', 'mm', 100, 150),
  makeSheet('a4', 'A4', 'mm', 210, 297),
];

function findById<T extends { readonly id: string }>(
  list: readonly T[],
  id: string,
  kind: string,
): T {
  const found = list.find((item) => item.id === id);
  if (!found) throw new Error(`Unknown ${kind}: ${id}`);
  return found;
}

export const getPassportPresetById = (id: PassportPresetId): PassportPreset =>
  findById(PASSPORT_PRESETS, id, 'passport preset');

export const getPrintSheetById = (id: PrintSheetId): PrintSheetSpec =>
  findById(PRINT_SHEETS, id, 'print sheet');

const clampCustomDim = (value: number, unit: PhysicalUnit): number =>
  !Number.isFinite(value)
    ? unit === 'mm'
      ? 35
      : 2
    : unit === 'mm'
      ? clampNumber(value, 10, 150)
      : clampNumber(value, 0.4, 6);

export function resolvePhotoDimensions(
  spec: PassportPreset,
  custom?: CustomPhotoSpec,
): ResolvedPhotoDimensions {
  const useCustom = spec.id === 'custom' && custom !== undefined;
  const unit = useCustom ? custom.unit : spec.unit;
  const w = useCustom ? clampCustomDim(custom.width, unit) : spec.width;
  const h = useCustom ? clampCustomDim(custom.height, unit) : spec.height;
  const isIn = unit === 'in';
  return {
    widthPx: isIn ? inchesToPixels(w) : mmToPixels(w),
    heightPx: isIn ? inchesToPixels(h) : mmToPixels(h),
    widthMm: isIn ? Number((w * MM_PER_INCH).toFixed(2)) : w,
    heightMm: isIn ? Number((h * MM_PER_INCH).toFixed(2)) : h,
    widthIn: isIn ? w : w / MM_PER_INCH,
    heightIn: isIn ? h : h / MM_PER_INCH,
  };
}

export function computeSheetTiling(
  photo: ResolvedPhotoDimensions,
  targetSheet: PrintSheetSpec,
  options: ComputeSheetTilingOptions = {},
): SheetTilingLayout {
  const desiredGap =
    options.includeGap === false ? 0 : (options.desiredGapPx ?? DEFAULT_TILE_GAP_PX);
  const { widthPx: sW, heightPx: sH } = targetSheet;

  const evalOrient = (tileW: number, tileH: number, rotatedTiles: boolean) => {
    const columns = Math.floor(sW / tileW);
    const rows = Math.floor(sH / tileH);
    const count = columns * rows;
    if (count <= 0) return { columns: 0, rows: 0, count: 0, gapPx: 0, tileW, tileH, rotatedTiles };
    const maxGapX = columns > 1 ? Math.floor((sW - columns * tileW) / (columns - 1)) : desiredGap;
    const maxGapY = rows > 1 ? Math.floor((sH - rows * tileH) / (rows - 1)) : desiredGap;
    const gapPx = desiredGap > 0 ? Math.max(0, Math.min(desiredGap, maxGapX, maxGapY)) : 0;
    return { columns, rows, count, gapPx, tileW, tileH, rotatedTiles };
  };

  const upright = evalOrient(photo.widthPx, photo.heightPx, false);
  const rotated =
    photo.widthPx === photo.heightPx ? upright : evalOrient(photo.heightPx, photo.widthPx, true);
  const best =
    rotated.count > upright.count ||
    (rotated.count === upright.count && rotated.gapPx > upright.gapPx)
      ? rotated
      : upright;

  const tiles: SheetTileRect[] = [];
  if (best.count > 0) {
    const ox = Math.floor((sW - (best.columns * best.tileW + (best.columns - 1) * best.gapPx)) / 2);
    const oy = Math.floor((sH - (best.rows * best.tileH + (best.rows - 1) * best.gapPx)) / 2);
    for (let r = 0; r < best.rows; r += 1) {
      for (let c = 0; c < best.columns; c += 1) {
        tiles.push({
          x: ox + c * (best.tileW + best.gapPx),
          y: oy + r * (best.tileH + best.gapPx),
          width: best.tileW,
          height: best.tileH,
        });
      }
    }
  }

  return {
    sheet: targetSheet,
    columns: best.columns,
    rows: best.rows,
    count: best.count,
    rotatedTiles: best.count > 0 ? best.rotatedTiles : false,
    tileWidthPx: best.count > 0 ? best.tileW : photo.widthPx,
    tileHeightPx: best.count > 0 ? best.tileH : photo.heightPx,
    gapPx: best.gapPx,
    tiles,
  };
}
