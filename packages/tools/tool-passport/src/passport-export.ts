import { toExactArrayBuffer } from '@suite/core';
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

const JPEG_SOI_0 = 0xff;
const JPEG_SOI_1 = 0xd8;
const JPEG_SOS = 0xda;
const JPEG_EOI = 0xd9;
const JPEG_COM = 0xfe;

function isStrippableJpegMarker(marker: number): boolean {
  // Strip APP1 (EXIF/XMP), APP3–APP13 (IPTC/etc.), APP15, and COM comments.
  // Preserve APP0 (JFIF), APP2 (ICC color profile), and APP14 (Adobe).
  if (marker === JPEG_COM) return true;
  if (marker === 0xe1) return true;
  if (marker >= 0xe3 && marker <= 0xed) return true;
  if (marker === 0xef) return true;
  return false;
}

/**
 * Inspects a JPEG byte stream for APP1 (EXIF/GPS/XMP), APP3–APP13, APP15, or COM metadata segments.
 */
export function hasJpegExifOrGps(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4 || bytes[0] !== JPEG_SOI_0 || bytes[1] !== JPEG_SOI_1) {
    return false;
  }
  let offset = 2;
  while (offset + 1 < bytes.byteLength) {
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.byteLength) break;
    const marker = bytes[offset] ?? 0;
    offset += 1;
    if (marker === JPEG_SOS || marker === JPEG_EOI) break;
    // Standalone markers without length field (RST0-RST7, TEM)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 1 >= bytes.byteLength) break;
    const length = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    if (length < 2 || offset + length > bytes.byteLength) break;
    if (isStrippableJpegMarker(marker)) {
      return true;
    }
    offset += length;
  }
  return false;
}

/**
 * Losslessly removes APP1 (EXIF/GPS/XMP), APP3–APP13, APP15, and COM segments from a JPEG stream.
 */
export function stripJpegExifMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength < 4 || bytes[0] !== JPEG_SOI_0 || bytes[1] !== JPEG_SOI_1) {
    return bytes;
  }

  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  let stripped = false;

  while (offset + 1 < bytes.byteLength) {
    const segStart = offset;
    if (bytes[offset] !== 0xff) {
      parts.push(bytes.subarray(offset));
      break;
    }
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.byteLength) {
      parts.push(bytes.subarray(segStart));
      break;
    }
    const marker = bytes[offset] ?? 0;
    offset += 1;

    if (marker === JPEG_SOS || marker === JPEG_EOI) {
      parts.push(bytes.subarray(segStart));
      break;
    }

    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(bytes.subarray(segStart, offset));
      continue;
    }

    if (offset + 1 >= bytes.byteLength) {
      parts.push(bytes.subarray(segStart));
      break;
    }

    const length = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    if (length < 2 || offset + length > bytes.byteLength) {
      parts.push(bytes.subarray(segStart));
      break;
    }

    const segEnd = offset + length;
    if (isStrippableJpegMarker(marker)) {
      stripped = true;
    } else {
      parts.push(bytes.subarray(segStart, segEnd));
    }
    offset = segEnd;
  }

  if (!stripped) {
    return bytes;
  }

  let total = 0;
  for (const part of parts) {
    total += part.byteLength;
  }
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const part of parts) {
    output.set(part, cursor);
    cursor += part.byteLength;
  }
  return output;
}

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

async function runBinarySearch(
  targetBytes: number,
  encodeAtQuality: (quality: number) => Promise<Uint8Array>,
  minQuality: number,
  maxQuality: number,
): Promise<{
  readonly bestUnder: { readonly quality: number; readonly bytes: Uint8Array } | null;
  readonly smallest: { readonly quality: number; readonly bytes: Uint8Array };
  readonly attempts: number;
}> {
  let attempts = 0;
  const maxBytes = await encodeAtQuality(maxQuality);
  attempts += 1;
  if (maxBytes.byteLength <= targetBytes) {
    const hit = { quality: maxQuality, bytes: maxBytes };
    return { bestUnder: hit, smallest: hit, attempts };
  }

  let bestUnder: { readonly quality: number; readonly bytes: Uint8Array } | null = null;
  let smallest: { readonly quality: number; readonly bytes: Uint8Array } = {
    quality: maxQuality,
    bytes: maxBytes,
  };

  let low = minQuality;
  let high = maxQuality - 1;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const bytes = await encodeAtQuality(mid);
    attempts += 1;

    if (bytes.byteLength < smallest.bytes.byteLength) {
      smallest = { quality: mid, bytes };
    }

    if (bytes.byteLength <= targetBytes) {
      bestUnder = { quality: mid, bytes };
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return { bestUnder, smallest, attempts };
}

/**
 * Binary-searches JPEG quality to guarantee output stays strictly <= `targetBytes`
 * whenever achievable, optionally falling back to a tighter encoder (e.g. MozJPEG)
 * if the primary Canvas encoder cannot meet a strict portal KB ceiling.
 */
export async function encodeJpegToTargetBytes(
  options: TargetJpegSearchOptions,
): Promise<TargetJpegSearchResult> {
  const minQuality = Math.max(5, Math.min(95, Math.round(options.minQuality ?? 15)));
  const maxQuality = Math.max(minQuality, Math.min(98, Math.round(options.maxQuality ?? 94)));

  const primary = await runBinarySearch(
    options.targetBytes,
    options.encodeAtQuality,
    minQuality,
    maxQuality,
  );

  if (primary.bestUnder) {
    return {
      bytes: primary.bestUnder.bytes,
      quality: primary.bestUnder.quality,
      metTarget: true,
      usedFallbackEncoder: false,
      attempts: primary.attempts,
    };
  }

  if (options.fallbackEncodeAtQuality) {
    const fallback = await runBinarySearch(
      options.targetBytes,
      options.fallbackEncodeAtQuality,
      minQuality,
      maxQuality,
    );
    const totalAttempts = primary.attempts + fallback.attempts;
    if (fallback.bestUnder) {
      return {
        bytes: fallback.bestUnder.bytes,
        quality: fallback.bestUnder.quality,
        metTarget: true,
        usedFallbackEncoder: true,
        attempts: totalAttempts,
      };
    }
    if (fallback.smallest.bytes.byteLength < primary.smallest.bytes.byteLength) {
      return {
        bytes: fallback.smallest.bytes,
        quality: fallback.smallest.quality,
        metTarget: false,
        usedFallbackEncoder: true,
        attempts: totalAttempts,
      };
    }
  }

  return {
    bytes: primary.smallest.bytes,
    quality: primary.smallest.quality,
    metTarget: false,
    usedFallbackEncoder: false,
    attempts: primary.attempts,
  };
}

async function encodeCanvasToJpegBytes(
  canvas: HTMLCanvasElement,
  qualityPercent: number,
): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Browser failed to encode JPEG image.'));
      },
      'image/jpeg',
      Math.max(0.05, Math.min(0.98, qualityPercent / 100)),
    );
  });
  const raw = new Uint8Array(await blob.arrayBuffer());
  return stripJpegExifMetadata(raw);
}

function releaseLocalCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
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
  /** Target byte ceiling (e.g. 240 * 1024), or null for high-quality 300 DPI JPEG. */
  readonly targetBytes: number | null;
  /** Allow lazy @suite/engine-image MozJPEG fallback if native Canvas exceeds targetBytes. */
  readonly allowMozJpegFallback?: boolean;
}

/**
 * Renders and exports a single 300 DPI zero-EXIF passport JPEG, optionally targeting a strict portal KB limit.
 */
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

    if (options.targetBytes === null || options.targetBytes <= 0) {
      const bytes = await encodeCanvasToJpegBytes(canvas, 94);
      const blob = new Blob([toExactArrayBuffer(bytes)], { type: 'image/jpeg' });
      return {
        bytes,
        blob,
        mime: 'image/jpeg',
        quality: 94,
        metTarget: true,
        usedMozJpeg: false,
      };
    }

    let mozJpegFallback: ((quality: number) => Promise<Uint8Array>) | undefined;
    if (options.allowMozJpegFallback !== false) {
      mozJpegFallback = async (quality: number): Promise<Uint8Array> => {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable.');
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const { createImageCodecRunner } = await import('@suite/engine-image');
        const runner = createImageCodecRunner();
        try {
          const encoded = await runner.encode({
            rgba: imageData.data,
            width: canvas.width,
            height: canvas.height,
            format: 'jpeg',
            quality,
            allowNativeFallback: false,
          });
          return stripJpegExifMetadata(encoded.bytes);
        } finally {
          runner.dispose();
        }
      };
    }

    const search = await encodeJpegToTargetBytes({
      targetBytes: options.targetBytes,
      encodeAtQuality: (q) => encodeCanvasToJpegBytes(canvas, q),
      fallbackEncodeAtQuality: mozJpegFallback,
      minQuality: 15,
      maxQuality: 94,
    });

    const blob = new Blob([toExactArrayBuffer(search.bytes)], { type: 'image/jpeg' });
    return {
      bytes: search.bytes,
      blob,
      mime: 'image/jpeg',
      quality: search.quality,
      metTarget: search.metTarget,
      usedMozJpeg: search.usedFallbackEncoder,
    };
  } finally {
    releaseLocalCanvas(canvas);
  }
}

export interface ExportPrintSheetOptions {
  readonly showCropMarks: boolean;
  readonly format: 'jpeg' | 'pdf';
}

/**
 * Embeds a 300 DPI sheet JPEG into an exact physical-dimension single-page PDF with stripped metadata.
 * Dynamically imports `@suite/engine-pdf` per ADR-0002/0003.
 */
export async function exportPrintSheetPdf(
  sheetJpegBytes: Uint8Array,
  sheet: PrintSheetSpec,
): Promise<Uint8Array> {
  const { loadPdfLib, stripPdfMetadata } = await import('@suite/engine-pdf');
  const { PDFDocument, PDFName } = await loadPdfLib();

  const pdfDoc = await PDFDocument.create();
  const pageWidthPt = sheet.widthIn * 72;
  const pageHeightPt = sheet.heightIn * 72;
  const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);

  const embedded = await pdfDoc.embedJpg(sheetJpegBytes);
  page.drawImage(embedded, {
    x: 0,
    y: 0,
    width: pageWidthPt,
    height: pageHeightPt,
  });

  stripPdfMetadata(pdfDoc, PDFName);
  return pdfDoc.save();
}

/**
 * Renders and exports a 300 DPI multi-up print sheet (.jpg or .pdf) with zero EXIF/PDF metadata,
 * releasing all intermediate canvases immediately upon completion or error.
 */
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
    const sheetJpegBytes = await encodeCanvasToJpegBytes(sheetCanvas, 94);

    if (options.format === 'pdf') {
      const pdfBytes = await exportPrintSheetPdf(sheetJpegBytes, layout.sheet);
      const blob = new Blob([toExactArrayBuffer(pdfBytes)], { type: 'application/pdf' });
      return {
        bytes: pdfBytes,
        blob,
        mime: 'application/pdf',
        quality: 94,
        metTarget: true,
        usedMozJpeg: false,
      };
    }

    const blob = new Blob([toExactArrayBuffer(sheetJpegBytes)], { type: 'image/jpeg' });
    return {
      bytes: sheetJpegBytes,
      blob,
      mime: 'image/jpeg',
      quality: 94,
      metTarget: true,
      usedMozJpeg: false,
    };
  } finally {
    releaseLocalCanvas(photoCanvas);
    releaseLocalCanvas(sheetCanvas);
  }
}
