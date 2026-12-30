import {
  clampNumber,
  IOS_MAX_CANVAS_PIXELS,
  type DeviceProfile,
  type QuarterTurnDegrees,
} from '@tools/core';

export const DESKTOP_MAX_STITCH_PIXELS = 64_000_000;
export const MAX_STITCH_CANVAS_EDGE_PX = 16_384;
export const ID_SHEET_DPI = 300;
export const MM_PER_INCH = 25.4;

export const ISO_ID1_MM = { width: 85.6, height: 53.98 } as const;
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
  readonly bottomTrimPx: number;
  readonly topTrimPx: number;
  readonly overlapPx: number;
}

export const EMPTY_SEAM_TRIM: SeamTrim = { bottomTrimPx: 0, topTrimPx: 0, overlapPx: 0 };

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

interface RotatedEntry {
  readonly item: StitchImageDescriptor;
  readonly width: number;
  readonly height: number;
}

interface RawLayout {
  readonly width: number;
  readonly height: number;
  readonly placements: StitchPlacement[];
}

export function getRotatedDimensions(
  naturalWidth: number,
  naturalHeight: number,
  rotation: QuarterTurnDegrees,
): { readonly width: number; readonly height: number } {
  const safeW = Math.max(1, Math.round(naturalWidth));
  const safeH = Math.max(1, Math.round(naturalHeight));
  return rotation === 90 || rotation === 270
    ? { width: safeH, height: safeW }
    : { width: safeW, height: safeH };
}

export const mmToPixels = (mm: number, dpi = ID_SHEET_DPI): number =>
  Math.max(1, Math.round((mm / MM_PER_INCH) * dpi));

export function clampStitchDimensions(
  naturalWidth: number,
  naturalHeight: number,
  device: Pick<DeviceProfile, 'isMobile' | 'isIosSafari'>,
): StitchCanvasClamp {
  const safeW = Math.max(1, Math.round(naturalWidth));
  const safeH = Math.max(1, Math.round(naturalHeight));
  const maxPixels =
    device.isMobile || device.isIosSafari ? IOS_MAX_CANVAS_PIXELS : DESKTOP_MAX_STITCH_PIXELS;

  const scale = Math.min(
    1,
    MAX_STITCH_CANVAS_EDGE_PX / Math.max(safeW, safeH),
    Math.sqrt(maxPixels / (safeW * safeH)),
  );
  if (scale >= 1) {
    return { width: safeW, height: safeH, scale: 1, wasClamped: false, maxPixels };
  }

  let width = clampNumber(Math.floor(safeW * scale), 1, MAX_STITCH_CANVAS_EDGE_PX);
  let height = clampNumber(Math.floor(safeH * scale), 1, MAX_STITCH_CANVAS_EDGE_PX);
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

const fullPlacement = (
  e: RotatedEntry,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
): StitchPlacement => ({
  itemId: e.item.id,
  rotation: e.item.rotation,
  sourceCrop: { sx: 0, sy: 0, sw: e.width, sh: e.height },
  dx,
  dy,
  dw,
  dh,
});

function fitInsideBox(
  e: RotatedEntry,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): StitchPlacement {
  const scale = Math.min(boxW / Math.max(1, e.width), boxH / Math.max(1, e.height));
  const dw = Math.max(1, e.width * scale);
  const dh = Math.max(1, e.height * scale);
  return fullPlacement(e, boxX + (boxW - dw) / 2, boxY + (boxH - dh) / 2, dw, dh);
}

function computeVerticalLayout(
  entries: readonly RotatedEntry[],
  gap: number,
  margin: number,
  seamTrims: readonly SeamTrim[],
): RawLayout {
  const targetW = Math.max(...entries.map((e) => e.width));
  const placements: StitchPlacement[] = [];
  let cursorY = margin;

  entries.forEach((entry, i) => {
    const normScale = targetW / entry.width;
    const normH = entry.height * normScale;
    const upperSeam = i > 0 ? seamTrims[i - 1] : undefined;
    const lowerSeam = i < entries.length - 1 ? seamTrims[i] : undefined;

    const topNorm = Math.min(
      Math.max(0, (upperSeam?.topTrimPx ?? 0) + (upperSeam?.overlapPx ?? 0)),
      Math.max(0, normH - 1),
    );
    const botNorm = Math.min(
      Math.max(0, lowerSeam?.bottomTrimPx ?? 0),
      Math.max(0, normH - topNorm - 1),
    );
    const visibleH = Math.max(1, normH - topNorm - botNorm);

    placements.push({
      itemId: entry.item.id,
      rotation: entry.item.rotation,
      sourceCrop: {
        sx: 0,
        sy: topNorm / normScale,
        sw: entry.width,
        sh: Math.max(1, entry.height - (topNorm + botNorm) / normScale),
      },
      dx: margin,
      dy: cursorY,
      dw: targetW,
      dh: visibleH,
    });
    cursorY += visibleH + (i < entries.length - 1 ? gap : 0);
  });

  return {
    width: Math.max(1, Math.round(targetW + margin * 2)),
    height: Math.max(1, Math.round(cursorY + margin)),
    placements,
  };
}

function computeHorizontalLayout(
  entries: readonly RotatedEntry[],
  gap: number,
  margin: number,
): RawLayout {
  const targetH = Math.max(...entries.map((e) => e.height));
  const placements: StitchPlacement[] = [];
  let cursorX = margin;

  entries.forEach((entry, i) => {
    const normW = entry.width * (targetH / entry.height);
    placements.push(fullPlacement(entry, cursorX, margin, normW, targetH));
    cursorX += normW + (i < entries.length - 1 ? gap : 0);
  });

  return {
    width: Math.max(1, Math.round(cursorX + margin)),
    height: Math.max(1, Math.round(targetH + margin * 2)),
    placements,
  };
}

function computeGridLayout(
  entries: readonly RotatedEntry[],
  gap: number,
  margin: number,
  gridColumns: GridColumns,
): RawLayout {
  const cols = Math.min(gridColumns, Math.max(1, entries.length));
  const rows = Math.ceil(entries.length / cols);
  const cellW = Math.max(...entries.map((e) => e.width));
  const ratios = entries.map((e) => e.height / Math.max(1, e.width)).toSorted((a, b) => a - b);
  const mid = Math.floor(ratios.length / 2);
  const medianRatio =
    ratios.length % 2 === 1
      ? (ratios[mid] ?? 1)
      : ((ratios[mid - 1] ?? 1) + (ratios[mid] ?? 1)) / 2;
  const cellH = Math.max(1, Math.round(cellW * medianRatio));

  return {
    width: Math.max(1, Math.round(cols * cellW + (cols - 1) * gap + margin * 2)),
    height: Math.max(1, Math.round(rows * cellH + (rows - 1) * gap + margin * 2)),
    placements: entries.map((e, i) =>
      fitInsideBox(
        e,
        margin + (i % cols) * (cellW + gap),
        margin + Math.floor(i / cols) * (cellH + gap),
        cellW,
        cellH,
      ),
    ),
  };
}

function computeIdSheetLayout(
  entries: readonly RotatedEntry[],
  gap: number,
  margin: number,
  paper: IdSheetPaper,
  sizing: IdSheetSizing,
): RawLayout {
  const paperMm = PAPER_DIMENSIONS_MM[paper];
  const sheetW = mmToPixels(paperMm.width);
  const sheetH = mmToPixels(paperMm.height);
  const count = entries.length;
  const printMargin = Math.max(mmToPixels(15), margin * 3);
  const baseGap = mmToPixels(12) + gap * 2;
  const availH = Math.max(1, sheetH - printMargin * 2);

  if (sizing === 'iso-id1') {
    let slotW = mmToPixels(ISO_ID1_MM.width);
    let slotH = mmToPixels(ISO_ID1_MM.height);
    let slotGap = baseGap;
    const rawTotalH = count * slotH + Math.max(0, count - 1) * slotGap;
    if (rawTotalH > availH) {
      const shrink = availH / rawTotalH;
      slotW = Math.max(1, slotW * shrink);
      slotH = Math.max(1, slotH * shrink);
      slotGap *= shrink;
    }
    const startY = (sheetH - (count * slotH + Math.max(0, count - 1) * slotGap)) / 2;
    const slotX = (sheetW - slotW) / 2;
    return {
      width: sheetW,
      height: sheetH,
      placements: entries.map((e, i) =>
        fitInsideBox(e, slotX, startY + i * (slotH + slotGap), slotW, slotH),
      ),
    };
  }

  const availW = Math.max(1, sheetW - printMargin * 2);
  const rawHeights = entries.map((e) => availW * (e.height / Math.max(1, e.width)));
  const rawStackH = rawHeights.reduce((s, h) => s + h, 0) + Math.max(0, count - 1) * baseGap;
  const fitScale = rawStackH > availH ? availH / rawStackH : 1;
  const scaledGap = baseGap * fitScale;
  const scaledHeights = rawHeights.map((h) => Math.max(1, h * fitScale));
  const scaledW = Math.max(1, availW * fitScale);
  const totalH = scaledHeights.reduce((s, h) => s + h, 0) + Math.max(0, count - 1) * scaledGap;

  let cursorY = (sheetH - totalH) / 2;
  const dx = (sheetW - scaledW) / 2;
  return {
    width: sheetW,
    height: sheetH,
    placements: entries.map((e, i) => {
      const dh = scaledHeights[i] ?? 1;
      const placed = fullPlacement(e, dx, cursorY, scaledW, dh);
      cursorY += dh + scaledGap;
      return placed;
    }),
  };
}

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

  const gap = clampNumber(Math.round(options.gapPx), 0, 64);
  const margin = clampNumber(Math.round(options.marginPx), 0, 120);
  const entries: RotatedEntry[] = items.map((item) => ({
    item,
    ...getRotatedDimensions(item.naturalWidth, item.naturalHeight, item.rotation),
  }));

  const raw =
    options.mode === 'vertical'
      ? computeVerticalLayout(entries, gap, margin, options.seamTrims)
      : options.mode === 'horizontal'
        ? computeHorizontalLayout(entries, gap, margin)
        : options.mode === 'grid'
          ? computeGridLayout(entries, gap, margin, options.gridColumns)
          : computeIdSheetLayout(entries, gap, margin, options.idSheetPaper, options.idSheetSizing);

  const clamped = clampStitchDimensions(raw.width, raw.height, device);
  const scale = clamped.wasClamped ? clamped.scale : 1;
  const placements = clamped.wasClamped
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
