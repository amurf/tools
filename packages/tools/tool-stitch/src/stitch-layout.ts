import { IOS_MAX_CANVAS_PIXELS, type DeviceProfile, type QuarterTurnDegrees } from '@suite/core';

export const DESKTOP_MAX_STITCH_PIXELS = 64_000_000;
export const MAX_STITCH_CANVAS_EDGE_PX = 16_384;
export const ID_SHEET_DPI = 300;
export const MM_PER_INCH = 25.4;

/** ISO/IEC 7810 ID-1 standard credit/driver's-license/ID card physical dimensions (mm). */
export const ISO_ID1_MM = {
  width: 85.6,
  height: 53.98,
} as const;

export const PAPER_DIMENSIONS_MM = {
  a4: { width: 210, height: 297 },
  letter: { width: 215.9, height: 279.4 },
} as const;

export const PAPER_DIMENSIONS_PT = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
} as const;

export type StitchLayoutMode = 'vertical' | 'horizontal' | 'grid' | 'id-sheet';
export type StitchBackground = 'white' | 'light' | 'dark' | 'transparent';
export type IdSheetPaper = 'a4' | 'letter';
export type IdSheetSizing = 'iso-id1' | 'fit-width';
export type GridColumns = 2 | 3;
export type StitchExportFormat = 'png' | 'jpeg' | 'pdf';
export type PdfPageSize = 'a4' | 'letter' | 'match-canvas';

export interface StitchImageDescriptor {
  readonly id: string;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  readonly rotation: QuarterTurnDegrees;
}

export interface SeamTrim {
  /** Pixels trimmed from the bottom of the upper image (normalized to output width). */
  readonly bottomTrimPx: number;
  /** Pixels trimmed from the top of the lower image (e.g. phone status bar / nav header). */
  readonly topTrimPx: number;
  /** Overlapping scroll pixels trimmed from the top of the lower image (cumulative with topTrimPx). */
  readonly overlapPx: number;
}

export const EMPTY_SEAM_TRIM: SeamTrim = {
  bottomTrimPx: 0,
  topTrimPx: 0,
  overlapPx: 0,
};

export interface StitchLayoutOptions {
  readonly mode: StitchLayoutMode;
  readonly gapPx: number;
  readonly marginPx: number;
  readonly gridColumns: GridColumns;
  readonly idSheetPaper: IdSheetPaper;
  readonly idSheetSizing: IdSheetSizing;
  readonly seamTrims: readonly SeamTrim[];
  readonly isMobile: boolean;
  readonly isIosSafari?: boolean;
}

export interface StitchSourceCrop {
  /** Post-rotation source pixel coordinates. */
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
}

export interface StitchPlacement {
  readonly itemId: string;
  readonly rotation: QuarterTurnDegrees;
  readonly sourceCrop: StitchSourceCrop;
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

export interface StitchCanvasClamp {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly wasClamped: boolean;
  readonly maxPixels: number;
}

export interface StitchLayoutPlan {
  readonly width: number;
  readonly height: number;
  readonly unclampedWidth: number;
  readonly unclampedHeight: number;
  readonly scale: number;
  readonly wasClamped: boolean;
  readonly pixelCount: number;
  readonly maxPixels: number;
  readonly placements: readonly StitchPlacement[];
}

export function getRotatedDimensions(
  naturalWidth: number,
  naturalHeight: number,
  rotation: QuarterTurnDegrees,
): { readonly width: number; readonly height: number } {
  const safeW = Math.max(1, Math.round(naturalWidth));
  const safeH = Math.max(1, Math.round(naturalHeight));
  if (rotation === 90 || rotation === 270) {
    return { width: safeH, height: safeW };
  }
  return { width: safeW, height: safeH };
}

export function mmToPixels(mm: number, dpi = ID_SHEET_DPI): number {
  return Math.max(1, Math.round((mm / MM_PER_INCH) * dpi));
}

/**
 * Clamps stitched canvas dimensions strictly within `<= 16 MP` on mobile/iOS Safari
 * and `<= 64 MP` on desktop (and within GPU max edge), preserving aspect ratio.
 */
export function clampStitchDimensions(
  naturalWidth: number,
  naturalHeight: number,
  device: Pick<DeviceProfile, 'isMobile' | 'isIosSafari'>,
): StitchCanvasClamp {
  const safeW = Math.max(1, Math.round(naturalWidth));
  const safeH = Math.max(1, Math.round(naturalHeight));
  const maxPixels =
    device.isMobile || device.isIosSafari ? IOS_MAX_CANVAS_PIXELS : DESKTOP_MAX_STITCH_PIXELS;

  let scale = 1;
  const longestEdge = Math.max(safeW, safeH);
  if (longestEdge > MAX_STITCH_CANVAS_EDGE_PX) {
    scale = Math.min(scale, MAX_STITCH_CANVAS_EDGE_PX / longestEdge);
  }
  const area = safeW * safeH;
  if (area > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / area));
  }

  if (scale >= 1) {
    return {
      width: safeW,
      height: safeH,
      scale: 1,
      wasClamped: false,
      maxPixels,
    };
  }

  let width = Math.max(1, Math.floor(safeW * scale));
  let height = Math.max(1, Math.floor(safeH * scale));
  width = Math.min(width, MAX_STITCH_CANVAS_EDGE_PX);
  height = Math.min(height, MAX_STITCH_CANVAS_EDGE_PX);

  while (width * height > maxPixels) {
    if (width >= height && width > 1) width -= 1;
    else if (height > 1) height -= 1;
    else break;
  }

  return {
    width,
    height,
    scale: Math.min(width / safeW, height / safeH),
    wasClamped: width !== safeW || height !== safeH,
    maxPixels,
  };
}

function fitRectInsideBox(
  itemW: number,
  itemH: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): { readonly dx: number; readonly dy: number; readonly dw: number; readonly dh: number } {
  const scale = Math.min(boxW / Math.max(1, itemW), boxH / Math.max(1, itemH));
  const dw = Math.max(1, itemW * scale);
  const dh = Math.max(1, itemH * scale);
  const dx = boxX + (boxW - dw) / 2;
  const dy = boxY + (boxH - dh) / 2;
  return { dx, dy, dw, dh };
}

function computeVerticalLayout(
  items: readonly StitchImageDescriptor[],
  gap: number,
  margin: number,
  seamTrims: readonly SeamTrim[],
): { readonly width: number; readonly height: number; readonly placements: StitchPlacement[] } {
  const rotated = items.map((item) => ({
    item,
    dims: getRotatedDimensions(item.naturalWidth, item.naturalHeight, item.rotation),
  }));
  const targetW = Math.max(...rotated.map((r) => r.dims.width));
  const placements: StitchPlacement[] = [];
  let cursorY = margin;

  for (let i = 0; i < rotated.length; i++) {
    const entry = rotated[i];
    if (!entry) continue;
    const { item, dims } = entry;
    const normScale = targetW / dims.width;
    const normH = dims.height * normScale;

    const upperSeam = i > 0 ? seamTrims[i - 1] : undefined;
    const lowerSeam = i < rotated.length - 1 ? seamTrims[i] : undefined;

    const rawTopSlice = Math.max(0, (upperSeam?.topTrimPx ?? 0) + (upperSeam?.overlapPx ?? 0));
    const topSliceNorm = Math.min(rawTopSlice, Math.max(0, normH - 1));
    const rawBottomSlice = Math.max(0, lowerSeam?.bottomTrimPx ?? 0);
    const bottomSliceNorm = Math.min(rawBottomSlice, Math.max(0, normH - topSliceNorm - 1));
    const visibleNormH = Math.max(1, normH - topSliceNorm - bottomSliceNorm);

    const sy = topSliceNorm / normScale;
    const sh = Math.max(1, dims.height - (topSliceNorm + bottomSliceNorm) / normScale);

    placements.push({
      itemId: item.id,
      rotation: item.rotation,
      sourceCrop: { sx: 0, sy, sw: dims.width, sh },
      dx: margin,
      dy: cursorY,
      dw: targetW,
      dh: visibleNormH,
    });

    cursorY += visibleNormH + (i < rotated.length - 1 ? gap : 0);
  }

  return {
    width: Math.max(1, Math.round(targetW + margin * 2)),
    height: Math.max(1, Math.round(cursorY + margin)),
    placements,
  };
}

function computeHorizontalLayout(
  items: readonly StitchImageDescriptor[],
  gap: number,
  margin: number,
): { readonly width: number; readonly height: number; readonly placements: StitchPlacement[] } {
  const rotated = items.map((item) => ({
    item,
    dims: getRotatedDimensions(item.naturalWidth, item.naturalHeight, item.rotation),
  }));
  const targetH = Math.max(...rotated.map((r) => r.dims.height));
  const placements: StitchPlacement[] = [];
  let cursorX = margin;

  for (let i = 0; i < rotated.length; i++) {
    const entry = rotated[i];
    if (!entry) continue;
    const { item, dims } = entry;
    const normScale = targetH / dims.height;
    const normW = dims.width * normScale;

    placements.push({
      itemId: item.id,
      rotation: item.rotation,
      sourceCrop: { sx: 0, sy: 0, sw: dims.width, sh: dims.height },
      dx: cursorX,
      dy: margin,
      dw: normW,
      dh: targetH,
    });

    cursorX += normW + (i < rotated.length - 1 ? gap : 0);
  }

  return {
    width: Math.max(1, Math.round(cursorX + margin)),
    height: Math.max(1, Math.round(targetH + margin * 2)),
    placements,
  };
}

function computeGridLayout(
  items: readonly StitchImageDescriptor[],
  gap: number,
  margin: number,
  gridColumns: GridColumns,
): { readonly width: number; readonly height: number; readonly placements: StitchPlacement[] } {
  const rotated = items.map((item) => ({
    item,
    dims: getRotatedDimensions(item.naturalWidth, item.naturalHeight, item.rotation),
  }));

  const cols = Math.min(gridColumns, Math.max(1, rotated.length));
  const rows = Math.ceil(rotated.length / cols);

  const cellW = Math.max(...rotated.map((r) => r.dims.width));
  const ratios = rotated
    .map((r) => r.dims.height / Math.max(1, r.dims.width))
    .toSorted((a, b) => a - b);
  const mid = Math.floor(ratios.length / 2);
  const medianRatio =
    ratios.length % 2 === 1
      ? (ratios[mid] ?? 1)
      : ((ratios[mid - 1] ?? 1) + (ratios[mid] ?? 1)) / 2;
  const cellH = Math.max(1, Math.round(cellW * medianRatio));

  const placements: StitchPlacement[] = [];
  for (let i = 0; i < rotated.length; i++) {
    const entry = rotated[i];
    if (!entry) continue;
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cellX = margin + col * (cellW + gap);
    const cellY = margin + row * (cellH + gap);
    const fitted = fitRectInsideBox(
      entry.dims.width,
      entry.dims.height,
      cellX,
      cellY,
      cellW,
      cellH,
    );

    placements.push({
      itemId: entry.item.id,
      rotation: entry.item.rotation,
      sourceCrop: { sx: 0, sy: 0, sw: entry.dims.width, sh: entry.dims.height },
      ...fitted,
    });
  }

  return {
    width: Math.max(1, Math.round(cols * cellW + (cols - 1) * gap + margin * 2)),
    height: Math.max(1, Math.round(rows * cellH + (rows - 1) * gap + margin * 2)),
    placements,
  };
}

function computeIdSheetLayout(
  items: readonly StitchImageDescriptor[],
  gap: number,
  margin: number,
  paper: IdSheetPaper,
  sizing: IdSheetSizing,
): { readonly width: number; readonly height: number; readonly placements: StitchPlacement[] } {
  const paperMm = PAPER_DIMENSIONS_MM[paper];
  const sheetW = mmToPixels(paperMm.width);
  const sheetH = mmToPixels(paperMm.height);
  const rotated = items.map((item) => ({
    item,
    dims: getRotatedDimensions(item.naturalWidth, item.naturalHeight, item.rotation),
  }));

  const count = rotated.length;
  const printMarginPx = Math.max(mmToPixels(15), margin * 3);
  const baseGapPx = mmToPixels(12) + gap * 2;
  const placements: StitchPlacement[] = [];

  if (sizing === 'iso-id1') {
    let slotW = mmToPixels(ISO_ID1_MM.width);
    let slotH = mmToPixels(ISO_ID1_MM.height);
    let slotGap = baseGapPx;

    const maxAvailH = Math.max(1, sheetH - printMarginPx * 2);
    const rawTotalH = count * slotH + Math.max(0, count - 1) * slotGap;
    if (rawTotalH > maxAvailH) {
      const shrink = maxAvailH / rawTotalH;
      slotW = Math.max(1, slotW * shrink);
      slotH = Math.max(1, slotH * shrink);
      slotGap = slotGap * shrink;
    }

    const totalH = count * slotH + Math.max(0, count - 1) * slotGap;
    const startY = (sheetH - totalH) / 2;
    const slotX = (sheetW - slotW) / 2;

    for (let i = 0; i < count; i++) {
      const entry = rotated[i];
      if (!entry) continue;
      const slotY = startY + i * (slotH + slotGap);
      const fitted = fitRectInsideBox(
        entry.dims.width,
        entry.dims.height,
        slotX,
        slotY,
        slotW,
        slotH,
      );
      placements.push({
        itemId: entry.item.id,
        rotation: entry.item.rotation,
        sourceCrop: { sx: 0, sy: 0, sw: entry.dims.width, sh: entry.dims.height },
        ...fitted,
      });
    }
  } else {
    const availW = Math.max(1, sheetW - printMarginPx * 2);
    const availH = Math.max(1, sheetH - printMarginPx * 2);
    const rawHeights = rotated.map((r) => availW * (r.dims.height / Math.max(1, r.dims.width)));
    const rawGapsTotal = Math.max(0, count - 1) * baseGapPx;
    const rawStackH = rawHeights.reduce((sum, h) => sum + h, 0) + rawGapsTotal;
    const fitScale = rawStackH > availH ? availH / rawStackH : 1;

    const scaledGap = baseGapPx * fitScale;
    const scaledHeights = rawHeights.map((h) => Math.max(1, h * fitScale));
    const scaledW = Math.max(1, availW * fitScale);
    const totalH =
      scaledHeights.reduce((sum, h) => sum + h, 0) + Math.max(0, count - 1) * scaledGap;

    let cursorY = (sheetH - totalH) / 2;
    const dx = (sheetW - scaledW) / 2;

    for (let i = 0; i < count; i++) {
      const entry = rotated[i];
      const dh = scaledHeights[i] ?? 1;
      if (!entry) continue;
      placements.push({
        itemId: entry.item.id,
        rotation: entry.item.rotation,
        sourceCrop: { sx: 0, sy: 0, sw: entry.dims.width, sh: entry.dims.height },
        dx,
        dy: cursorY,
        dw: scaledW,
        dh,
      });
      cursorY += dh + scaledGap;
    }
  }

  return { width: sheetW, height: sheetH, placements };
}

/**
 * Computes deterministic output geometry and source crops for all 4 Stitch layout modes,
 * enforcing mobile (`<= 16 MP`) and desktop (`<= 64 MP`) canvas ceilings without distortion.
 */
export function computeStitchLayout(
  items: readonly StitchImageDescriptor[],
  options: StitchLayoutOptions,
): StitchLayoutPlan {
  const device = {
    isMobile: options.isMobile,
    isIosSafari: options.isIosSafari ?? options.isMobile,
  };
  const maxPixels =
    device.isMobile || device.isIosSafari ? IOS_MAX_CANVAS_PIXELS : DESKTOP_MAX_STITCH_PIXELS;

  if (items.length === 0) {
    return {
      width: 0,
      height: 0,
      unclampedWidth: 0,
      unclampedHeight: 0,
      scale: 1,
      wasClamped: false,
      pixelCount: 0,
      maxPixels,
      placements: [],
    };
  }

  const gap = Math.max(0, Math.min(64, Math.round(options.gapPx)));
  const margin = Math.max(0, Math.min(120, Math.round(options.marginPx)));

  let raw: {
    readonly width: number;
    readonly height: number;
    readonly placements: StitchPlacement[];
  };

  switch (options.mode) {
    case 'vertical':
      raw = computeVerticalLayout(items, gap, margin, options.seamTrims);
      break;
    case 'horizontal':
      raw = computeHorizontalLayout(items, gap, margin);
      break;
    case 'grid':
      raw = computeGridLayout(items, gap, margin, options.gridColumns);
      break;
    case 'id-sheet':
      raw = computeIdSheetLayout(items, gap, margin, options.idSheetPaper, options.idSheetSizing);
      break;
  }

  const clamped = clampStitchDimensions(raw.width, raw.height, device);
  const scale = clamped.wasClamped ? clamped.scale : 1;

  const placements: StitchPlacement[] = clamped.wasClamped
    ? raw.placements.map((p) => ({
        ...p,
        dx: p.dx * scale,
        dy: p.dy * scale,
        dw: Math.max(1, p.dw * scale),
        dh: Math.max(1, p.dh * scale),
      }))
    : raw.placements;

  return {
    width: clamped.width,
    height: clamped.height,
    unclampedWidth: raw.width,
    unclampedHeight: raw.height,
    scale,
    wasClamped: clamped.wasClamped,
    pixelCount: clamped.width * clamped.height,
    maxPixels: clamped.maxPixels,
    placements,
  };
}
