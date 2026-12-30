import { clampNumber, releaseCanvas, toExactArrayBuffer } from '@tools/core';
import type {
  PrintSheetSpec,
  ResolvedPhotoDimensions,
  SheetTilingLayout,
} from './passport-presets.ts';
import {
  renderPassportPhotoToCanvas,
  renderPrintSheetToCanvas,
  type PassportFramingState,
  type PassportLightingState,
} from './passport-render.ts';

export const PORTAL_TARGET_PRESETS_KB = [240, 500, 1024] as const;

export interface TargetJpegSearchOptions {
  readonly targetBytes: number;
  readonly encodeAtQuality: (quality: number) => Promise<Uint8Array>;
  readonly fallbackEncodeAtQuality?: (quality: number) => Promise<Uint8Array>;
  readonly minQuality?: number;
  readonly maxQuality?: number;
}

export interface TargetJpegSearchResult {
  readonly bytes: Uint8Array;
  readonly quality: number;
  readonly metTarget: boolean;
  readonly usedFallbackEncoder: boolean;
  readonly attempts: number;
}

export interface PassportExportArtifact {
  readonly bytes: Uint8Array;
  readonly blob: Blob;
  readonly mime: 'image/jpeg' | 'application/pdf';
  readonly quality: number;
  readonly metTarget: boolean;
  readonly usedMozJpeg: boolean;
}

export interface ExportSinglePhotoOptions {
  readonly targetBytes: number | null;
  readonly allowMozJpegFallback?: boolean;
}

export interface ExportPrintSheetOptions {
  readonly showCropMarks: boolean;
  readonly format: 'jpeg' | 'pdf';
}

export function hasJpegExifOrGps(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let i = 2;
  while (i + 1 < bytes.byteLength && bytes[i] === 0xff) {
    while (i < bytes.byteLength && bytes[i] === 0xff) i += 1;
    if (i >= bytes.byteLength) break;
    const m = bytes[i++] ?? 0;
    if (m === 0xda || m === 0xd9) break;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) continue;
    if (i + 1 >= bytes.byteLength) break;
    const len = ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0);
    if (len < 2 || i + len > bytes.byteLength) break;
    if (m === 0xfe || m === 0xe1 || (m >= 0xe3 && m <= 0xed) || m === 0xef) return true;
    i += len;
  }
  return false;
}

async function runBinarySearch(
  targetBytes: number,
  encode: (q: number) => Promise<Uint8Array>,
  minQ: number,
  maxQ: number,
) {
  let attempts = 1;
  const maxBytes = await encode(maxQ);
  let smallest = { quality: maxQ, bytes: maxBytes };
  if (maxBytes.byteLength <= targetBytes) return { bestUnder: smallest, smallest, attempts };

  let bestUnder: { readonly quality: number; readonly bytes: Uint8Array } | null = null;
  let low = minQ;
  let high = maxQ - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const bytes = await encode(mid);
    attempts += 1;
    if (bytes.byteLength < smallest.bytes.byteLength) smallest = { quality: mid, bytes };
    if (bytes.byteLength <= targetBytes) {
      bestUnder = { quality: mid, bytes };
      low = mid + 1;
    } else high = mid - 1;
  }
  return { bestUnder, smallest, attempts };
}

export async function encodeJpegToTargetBytes(
  options: TargetJpegSearchOptions,
): Promise<TargetJpegSearchResult> {
  const minQ = clampNumber(Math.round(options.minQuality ?? 15), 5, 95);
  const maxQ = clampNumber(Math.round(options.maxQuality ?? 94), minQ, 98);
  const p = await runBinarySearch(options.targetBytes, options.encodeAtQuality, minQ, maxQ);
  if (p.bestUnder) {
    return { ...p.bestUnder, metTarget: true, usedFallbackEncoder: false, attempts: p.attempts };
  }
  if (options.fallbackEncodeAtQuality) {
    const fb = await runBinarySearch(
      options.targetBytes,
      options.fallbackEncodeAtQuality,
      minQ,
      maxQ,
    );
    const attempts = p.attempts + fb.attempts;
    if (fb.bestUnder)
      return { ...fb.bestUnder, metTarget: true, usedFallbackEncoder: true, attempts };
    if (fb.smallest.bytes.byteLength < p.smallest.bytes.byteLength) {
      return { ...fb.smallest, metTarget: false, usedFallbackEncoder: true, attempts };
    }
  }
  return { ...p.smallest, metTarget: false, usedFallbackEncoder: false, attempts: p.attempts };
}

async function encodeCanvasJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  const { encodeCanvasToCleanImage } = await import('@tools/engine-image');
  return (
    await encodeCanvasToCleanImage(canvas, { format: 'jpeg', quality: clampNumber(quality, 5, 98) })
  ).bytes;
}

const makeArtifact = (
  bytes: Uint8Array,
  mime: 'image/jpeg' | 'application/pdf',
  quality: number,
  metTarget = true,
  usedMozJpeg = false,
): PassportExportArtifact => ({
  bytes,
  blob: new Blob([toExactArrayBuffer(bytes)], { type: mime }),
  mime,
  quality,
  metTarget,
  usedMozJpeg,
});

export async function exportSinglePassportJpeg(
  source: CanvasImageSource & { readonly width: number; readonly height: number },
  dims: ResolvedPhotoDimensions,
  framing: PassportFramingState,
  lighting: PassportLightingState,
  options: ExportSinglePhotoOptions,
): Promise<PassportExportArtifact> {
  const canvas = document.createElement('canvas');
  try {
    renderPassportPhotoToCanvas(canvas, source, dims.widthPx, dims.heightPx, framing, lighting);
    if (!options.targetBytes || options.targetBytes <= 0) {
      return makeArtifact(await encodeCanvasJpeg(canvas, 94), 'image/jpeg', 94);
    }

    const fallbackEncodeAtQuality =
      options.allowMozJpegFallback === false
        ? undefined
        : async (quality: number): Promise<Uint8Array> => {
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Canvas 2D context unavailable.');
            const { encodeCleanImage } = await import('@tools/engine-image');
            return (
              await encodeCleanImage({
                rgba: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
                width: canvas.width,
                height: canvas.height,
                format: 'jpeg',
                quality,
                preferWasm: true,
                allowNativeFallback: false,
              })
            ).bytes;
          };

    const s = await encodeJpegToTargetBytes({
      targetBytes: options.targetBytes,
      encodeAtQuality: (q) => encodeCanvasJpeg(canvas, q),
      fallbackEncodeAtQuality,
      minQuality: 15,
      maxQuality: 94,
    });
    return makeArtifact(s.bytes, 'image/jpeg', s.quality, s.metTarget, s.usedFallbackEncoder);
  } finally {
    releaseCanvas(canvas);
  }
}

export async function exportPrintSheetPdf(
  sheetJpegBytes: Uint8Array,
  sheet: PrintSheetSpec,
): Promise<Uint8Array> {
  const { buildPdfFromImages } = await import('@tools/engine-pdf');
  return buildPdfFromImages([
    {
      bytes: sheetJpegBytes,
      mime: 'image/jpeg',
      pageWidthPt: sheet.widthIn * 72,
      pageHeightPt: sheet.heightIn * 72,
      fillPage: true,
    },
  ]);
}

export async function exportPrintSheetArtifact(
  source: CanvasImageSource & { readonly width: number; readonly height: number },
  dims: ResolvedPhotoDimensions,
  framing: PassportFramingState,
  lighting: PassportLightingState,
  layout: SheetTilingLayout,
  options: ExportPrintSheetOptions,
): Promise<PassportExportArtifact> {
  const photoCanvas = document.createElement('canvas');
  const sheetCanvas = document.createElement('canvas');
  try {
    renderPassportPhotoToCanvas(
      photoCanvas,
      source,
      dims.widthPx,
      dims.heightPx,
      framing,
      lighting,
    );
    renderPrintSheetToCanvas(sheetCanvas, photoCanvas, layout, {
      showCropMarks: options.showCropMarks,
    });
    const jpeg = await encodeCanvasJpeg(sheetCanvas, 94);
    return options.format === 'pdf'
      ? makeArtifact(await exportPrintSheetPdf(jpeg, layout.sheet), 'application/pdf', 94)
      : makeArtifact(jpeg, 'image/jpeg', 94);
  } finally {
    releaseCanvas(photoCanvas);
    releaseCanvas(sheetCanvas);
  }
}
