import {
  createEphemeralWorkerRunner,
  toExactArrayBuffer,
  WorkerRunnerError,
  type DeviceProfile,
  type WorkerLike,
} from '@suite/core';
import type { DecodedRgbaImage, EncodedImageResult } from '@suite/engine-image';
import type { QuadCorners, ScanPdfPageSize } from './homography.ts';
import type { ScanWorkerRequest, ScanWorkerResult } from './scan.worker.ts';

export type ScanEngineErrorCode =
  | 'INVALID_QUAD'
  | 'DECODE_FAILED'
  | 'PROCESS_FAILED'
  | 'EXPORT_FAILED'
  | 'CANCELLED';

export class ScanEngineError extends Error {
  readonly code: ScanEngineErrorCode;

  constructor(code: ScanEngineErrorCode, message: string) {
    super(message);
    this.name = 'ScanEngineError';
    this.code = code;
  }
}

export interface ScanWorkerRunner {
  readonly isRunning: () => boolean;
  readonly process: (
    request: ScanWorkerRequest,
    options?: { readonly onProgress?: (progress: number) => void },
  ) => Promise<ScanWorkerResult>;
  readonly cancel: () => void;
  readonly dispose: () => void;
}

export interface ExportableScanPage {
  readonly bytes: Uint8Array;
  readonly mime: 'image/jpeg' | 'image/png';
  readonly width: number;
  readonly height: number;
}

export interface ExportScannedPdfOptions {
  readonly pageSize: ScanPdfPageSize;
  readonly filename?: string;
  readonly shouldCancel?: () => boolean;
  readonly onProgress?: (progress: number) => void;
}

export interface ExportScannedImagesOptions {
  readonly format: 'jpeg' | 'png';
  readonly shouldCancel?: () => boolean;
  readonly onProgress?: (progress: number) => void;
}

export interface ScanExportResult {
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly filename: string;
  readonly mime: string;
  readonly pageCount: number;
}

function parseScanWorkerResult(raw: unknown): ScanWorkerResult {
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('rgba' in raw) ||
    !(raw.rgba instanceof Uint8ClampedArray) ||
    !('width' in raw) ||
    typeof raw.width !== 'number' ||
    !('height' in raw) ||
    typeof raw.height !== 'number' ||
    !('wasClamped' in raw) ||
    typeof raw.wasClamped !== 'boolean'
  ) {
    throw new Error('Incomplete scan worker output.');
  }
  return {
    rgba: raw.rgba,
    width: raw.width,
    height: raw.height,
    wasClamped: raw.wasClamped,
  };
}

/**
 * Creates a single-concurrency ephemeral Web Worker runner for perspective dewarp + scan filters.
 * Terminates the underlying Worker immediately on completion, cancellation, error, or dispose.
 */
export function createScanWorkerRunner(options?: {
  readonly createWorker?: () => WorkerLike;
}): ScanWorkerRunner {
  const createWorker =
    options?.createWorker ??
    (() => new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' }));

  const runner = createEphemeralWorkerRunner<ScanWorkerRequest, ScanWorkerResult>(
    createWorker,
    parseScanWorkerResult,
  );

  return {
    isRunning: () => runner.isRunning(),
    async process(request, runOptions) {
      // Copy source RGBA buffer and detach any reactive Proxy wrappers from quad coordinates
      const srcCopy = new Uint8ClampedArray(request.srcRgba);
      const plainQuad: QuadCorners = [
        { x: request.quadNorm[0].x, y: request.quadNorm[0].y },
        { x: request.quadNorm[1].x, y: request.quadNorm[1].y },
        { x: request.quadNorm[2].x, y: request.quadNorm[2].y },
        { x: request.quadNorm[3].x, y: request.quadNorm[3].y },
      ];
      const payload: ScanWorkerRequest = {
        srcRgba: srcCopy,
        srcWidth: request.srcWidth,
        srcHeight: request.srcHeight,
        quadNorm: plainQuad,
        preset: request.preset,
        filterMode: request.filterMode,
        contrast: request.contrast,
        isMobile: request.isMobile,
        maxLongEdge: request.maxLongEdge,
      };
      try {
        return await runner.run(payload, {
          transfer: [srcCopy.buffer],
          onProgress: runOptions?.onProgress,
        });
      } catch (error: unknown) {
        if (error instanceof WorkerRunnerError) {
          if (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED') {
            throw new ScanEngineError('CANCELLED', error.message);
          }
          if (/quad|corner|convex|collinear|degenerate/i.test(error.message)) {
            throw new ScanEngineError('INVALID_QUAD', error.message);
          }
          throw new ScanEngineError('PROCESS_FAILED', error.message);
        }
        throw new ScanEngineError(
          'PROCESS_FAILED',
          error instanceof Error ? error.message : 'Perspective scan processing failed.',
        );
      }
    },
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}

/**
 * Rotates an RGBA image buffer 90 degrees clockwise.
 */
export function rotateRgbaClockwise90(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { readonly rgba: Uint8ClampedArray; readonly width: number; readonly height: number } {
  const outWidth = height;
  const outHeight = width;
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);

  for (let y = 0; y < height; y += 1) {
    const dstX = height - 1 - y;
    for (let x = 0; x < width; x += 1) {
      const dstY = x;
      const srcIdx = (y * width + x) * 4;
      const dstIdx = (dstY * outWidth + dstX) * 4;
      out[dstIdx] = rgba[srcIdx] ?? 0;
      out[dstIdx + 1] = rgba[srcIdx + 1] ?? 0;
      out[dstIdx + 2] = rgba[srcIdx + 2] ?? 0;
      out[dstIdx + 3] = rgba[srcIdx + 3] ?? 255;
    }
  }

  return { rgba: out, width: outWidth, height: outHeight };
}

/**
 * Decodes a local photo file into RGBA pixels via lazy `@suite/engine-image`.
 */
export async function decodePhotoFile(
  file: Blob,
  device: DeviceProfile,
): Promise<DecodedRgbaImage> {
  try {
    const { decodeImageToRgba } = await import('@suite/engine-image');
    const maxEdge = device.isMobile ? 2400 : 3600;
    return await decodeImageToRgba(file, {
      device,
      maxWidth: maxEdge,
      maxHeight: maxEdge,
      autoClampMobile: true,
    });
  } catch (error: unknown) {
    throw new ScanEngineError(
      'DECODE_FAILED',
      error instanceof Error ? error.message : 'Could not decode this photo.',
    );
  }
}

/**
 * Strips APP1 (EXIF/XMP), APP13 (IPTC/Photoshop), and COM markers from a JPEG byte stream.
 * Guards against macOS/iOS WebKit CoreGraphics injecting synthetic EXIF/Photoshop APP segments
 * during `canvas.toBlob('image/jpeg')`.
 */
export function stripJpegAppMetadata(jpegBytes: Uint8Array): Uint8Array {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return jpegBytes;
  }

  const parts: Uint8Array[] = [jpegBytes.subarray(0, 2)];
  let offset = 2;

  while (offset + 1 < jpegBytes.length) {
    if (jpegBytes[offset] !== 0xff) {
      parts.push(jpegBytes.subarray(offset));
      break;
    }

    // Skip fill 0xFF padding bytes
    while (offset < jpegBytes.length && jpegBytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= jpegBytes.length) break;

    const marker = jpegBytes[offset] ?? 0;
    const segmentStart = offset - 1;
    offset += 1;

    // Start of Scan (DA) or End of Image (D9): copy remainder verbatim
    if (marker === 0xda || marker === 0xd9) {
      parts.push(jpegBytes.subarray(segmentStart));
      break;
    }

    // Standalone markers without length (RST0..RST7, TEM, SOI)
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      parts.push(jpegBytes.subarray(segmentStart, offset));
      continue;
    }

    if (offset + 1 >= jpegBytes.length) {
      parts.push(jpegBytes.subarray(segmentStart));
      break;
    }

    const segLen = ((jpegBytes[offset] ?? 0) << 8) | (jpegBytes[offset + 1] ?? 0);
    if (segLen < 2 || offset + segLen > jpegBytes.length) {
      parts.push(jpegBytes.subarray(segmentStart));
      break;
    }

    const segmentEnd = offset + segLen;
    // Drop APP1 (EXIF/XMP), APP3..APP13 (IPTC/Photoshop), APP15, and COM (0xFE)
    const shouldStrip =
      marker === 0xe1 || (marker >= 0xe3 && marker <= 0xed) || marker === 0xef || marker === 0xfe;

    if (!shouldStrip) {
      parts.push(jpegBytes.subarray(segmentStart, segmentEnd));
    }
    offset = segmentEnd;
  }

  const totalLength = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of parts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

/**
 * Encodes processed RGBA pixels into a zero-EXIF JPEG or PNG via lazy `@suite/engine-image`.
 */
export async function encodeRgbaToCleanImage(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  format: 'jpeg' | 'png',
  quality: number,
): Promise<EncodedImageResult> {
  try {
    const { encodeRgbaWithNativeCanvas } = await import('@suite/engine-image');
    const encoded = await encodeRgbaWithNativeCanvas(rgba, width, height, format, quality);
    if (format === 'jpeg') {
      const cleanBytes = stripJpegAppMetadata(encoded.bytes);
      if (cleanBytes.length !== encoded.bytes.length) {
        return {
          ...encoded,
          bytes: cleanBytes,
          blob: new Blob([toExactArrayBuffer(cleanBytes)], { type: encoded.mime }),
        };
      }
    }
    return encoded;
  } catch (error: unknown) {
    throw new ScanEngineError(
      'EXPORT_FAILED',
      error instanceof Error ? error.message : 'Could not encode scanned image.',
    );
  }
}

const PDF_PAGE_SIZES: Readonly<Record<'a4' | 'letter', readonly [number, number]>> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

function computePdfPageDimensionsPt(
  imgWidth: number,
  imgHeight: number,
  pageSize: ScanPdfPageSize,
): { readonly pageW: number; readonly pageH: number; readonly margin: number } {
  const isLandscape = imgWidth > imgHeight;
  if (pageSize === 'fit') {
    // Map rectified pixels to 72 pt/in assuming ~200 DPI, keeping sensible bounds
    const ptScale = 72 / 200;
    const rawW = imgWidth * ptScale;
    const rawH = imgHeight * ptScale;
    const minLong = 288;
    const maxLong = 1440;
    const longEdge = Math.max(rawW, rawH);
    const clampScale =
      longEdge < minLong ? minLong / longEdge : longEdge > maxLong ? maxLong / longEdge : 1;
    return {
      pageW: Math.max(72, rawW * clampScale),
      pageH: Math.max(72, rawH * clampScale),
      margin: 0,
    };
  }

  const [shortPt, longPt] = PDF_PAGE_SIZES[pageSize];
  return {
    pageW: isLandscape ? longPt : shortPt,
    pageH: isLandscape ? shortPt : longPt,
    margin: 18,
  };
}

/**
 * Builds a clean, metadata-stripped multi-page PDF from processed scan pages
 * using lazily imported `@suite/engine-pdf` (`@cantoo/pdf-lib`).
 */
export async function exportScannedPdf(
  pages: readonly ExportableScanPage[],
  options: ExportScannedPdfOptions,
): Promise<ScanExportResult> {
  if (pages.length === 0) {
    throw new ScanEngineError('EXPORT_FAILED', 'Add at least one page before exporting.');
  }

  const { loadPdfLib, stripPdfMetadata } = await import('@suite/engine-pdf');
  const { PDFDocument, PDFName } = await loadPdfLib();

  const pdfDoc = await PDFDocument.create({ updateMetadata: false });
  const total = pages.length;

  for (let i = 0; i < total; i += 1) {
    if (options.shouldCancel?.()) {
      throw new ScanEngineError('CANCELLED', 'PDF export cancelled.');
    }

    const pageData = pages[i];
    if (!pageData) continue;

    const embedded =
      pageData.mime === 'image/png'
        ? await pdfDoc.embedPng(pageData.bytes)
        : await pdfDoc.embedJpg(pageData.bytes);

    const { pageW, pageH, margin } = computePdfPageDimensionsPt(
      pageData.width,
      pageData.height,
      options.pageSize,
    );
    const pdfPage = pdfDoc.addPage([pageW, pageH]);

    const availW = Math.max(1, pageW - margin * 2);
    const availH = Math.max(1, pageH - margin * 2);
    const scale = Math.min(availW / pageData.width, availH / pageData.height);
    const drawW = pageData.width * scale;
    const drawH = pageData.height * scale;
    const drawX = (pageW - drawW) * 0.5;
    const drawY = (pageH - drawH) * 0.5;

    pdfPage.drawImage(embedded, {
      x: drawX,
      y: drawY,
      width: drawW,
      height: drawH,
    });

    options.onProgress?.(Math.round(((i + 1) / total) * 90));
  }

  stripPdfMetadata(pdfDoc, PDFName);
  const bytes = await pdfDoc.save({ useObjectStreams: true });
  options.onProgress?.(100);

  const filename = options.filename ?? 'scanned-document.pdf';
  const blob = new Blob([toExactArrayBuffer(bytes)], { type: 'application/pdf' });
  return {
    blob,
    bytes,
    filename,
    mime: 'application/pdf',
    pageCount: total,
  };
}

/**
 * Exports a single EXIF-stripped JPEG/PNG directly, or packages 2+ scanned pages into
 * a local ZIP archive via lazily imported `client-zip`.
 */
export async function exportScannedImages(
  pages: readonly ExportableScanPage[],
  options: ExportScannedImagesOptions,
): Promise<ScanExportResult> {
  if (pages.length === 0) {
    throw new ScanEngineError('EXPORT_FAILED', 'Add at least one page before exporting.');
  }

  const ext = options.format === 'png' ? 'png' : 'jpg';
  const mime = options.format === 'png' ? 'image/png' : 'image/jpeg';

  if (pages.length === 1) {
    const first = pages[0];
    if (!first) {
      throw new ScanEngineError('EXPORT_FAILED', 'Missing scanned page.');
    }
    options.onProgress?.(100);
    return {
      blob: new Blob([toExactArrayBuffer(first.bytes)], { type: mime }),
      bytes: first.bytes,
      filename: `scan-page-01.${ext}`,
      mime,
      pageCount: 1,
    };
  }

  if (options.shouldCancel?.()) {
    throw new ScanEngineError('CANCELLED', 'Image export cancelled.');
  }

  const { downloadZip } = await import('client-zip');
  const entries = pages.map((pageData, index) => ({
    name: `scan-page-${String(index + 1).padStart(2, '0')}.${ext}`,
    input: pageData.bytes,
  }));

  const zipResponse = downloadZip(entries);
  const bytes = new Uint8Array(await zipResponse.arrayBuffer());
  options.onProgress?.(100);

  return {
    blob: new Blob([toExactArrayBuffer(bytes)], { type: 'application/zip' }),
    bytes,
    filename: 'scanned-pages.zip',
    mime: 'application/zip',
    pageCount: pages.length,
  };
}
