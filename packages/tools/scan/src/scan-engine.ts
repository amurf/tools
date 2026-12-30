import {
  createEphemeralWorkerRunner,
  toExactArrayBuffer,
  WorkerRunnerError,
  type DeviceProfile,
  type WorkerLike,
} from '@tools/core';
import type { DecodedRgbaImage, EncodedImageResult } from '@tools/engine-image';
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
 * Decodes a local photo file into RGBA pixels via lazy `@tools/engine-image`.
 */
export async function decodePhotoFile(
  file: Blob,
  device: DeviceProfile,
): Promise<DecodedRgbaImage> {
  try {
    const { decodeImageToRgba } = await import('@tools/engine-image');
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
 * Encodes processed RGBA pixels into a zero-EXIF JPEG or PNG via lazy `@tools/engine-image`.
 */
export async function encodeRgbaToCleanImage(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  format: 'jpeg' | 'png',
  quality: number,
): Promise<EncodedImageResult> {
  try {
    const { encodeRgbaWithNativeCanvas } = await import('@tools/engine-image');
    return await encodeRgbaWithNativeCanvas(rgba, width, height, format, quality);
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
 * using lazily imported `@tools/engine-pdf` (`@cantoo/pdf-lib`).
 */
export async function exportScannedPdf(
  pages: readonly ExportableScanPage[],
  options: ExportScannedPdfOptions,
): Promise<ScanExportResult> {
  if (pages.length === 0) {
    throw new ScanEngineError('EXPORT_FAILED', 'Add at least one page before exporting.');
  }

  const { buildPdfFromImages } = await import('@tools/engine-pdf');
  const pageInputs = pages.map((pageData) => {
    const { pageW, pageH, margin } = computePdfPageDimensionsPt(
      pageData.width,
      pageData.height,
      options.pageSize,
    );
    return {
      bytes: pageData.bytes,
      mime: pageData.mime,
      pageWidthPt: pageW,
      pageHeightPt: pageH,
      marginPt: margin,
      imageWidth: pageData.width,
      imageHeight: pageData.height,
    };
  });

  let bytes: Uint8Array;
  try {
    bytes = await buildPdfFromImages(pageInputs, {
      shouldCancel: options.shouldCancel,
      onProgress: options.onProgress,
      useObjectStreams: true,
    });
  } catch (error: unknown) {
    if (options.shouldCancel?.()) {
      throw new ScanEngineError('CANCELLED', 'PDF export cancelled.');
    }
    throw error;
  }

  const filename = options.filename ?? 'scanned-document.pdf';
  const blob = new Blob([toExactArrayBuffer(bytes)], { type: 'application/pdf' });
  return {
    blob,
    bytes,
    filename,
    mime: 'application/pdf',
    pageCount: pages.length,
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
