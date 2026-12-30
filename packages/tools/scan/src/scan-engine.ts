import { downloadZip } from 'client-zip';
import {
  createEphemeralWorkerRunner,
  isRecord,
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

async function wrapError<T>(
  code: ScanEngineErrorCode,
  fallback: string,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (error: unknown) {
    throw new ScanEngineError(code, error instanceof Error ? error.message : fallback);
  }
}

function parseScanWorkerResult(raw: unknown): ScanWorkerResult {
  if (
    !isRecord(raw) ||
    !(raw.rgba instanceof Uint8ClampedArray) ||
    typeof raw.width !== 'number' ||
    typeof raw.height !== 'number' ||
    typeof raw.wasClamped !== 'boolean'
  ) {
    throw new Error('Incomplete scan worker output.');
  }
  return { rgba: raw.rgba, width: raw.width, height: raw.height, wasClamped: raw.wasClamped };
}

export function createScanWorkerRunner(options?: {
  readonly createWorker?: () => WorkerLike;
}): ScanWorkerRunner {
  const runner = createEphemeralWorkerRunner<ScanWorkerRequest, ScanWorkerResult>(
    options?.createWorker ??
      (() => new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' })),
    parseScanWorkerResult,
  );
  return {
    isRunning: () => runner.isRunning(),
    async process(request, runOptions) {
      const srcCopy = new Uint8ClampedArray(request.srcRgba);
      const [q0, q1, q2, q3] = request.quadNorm;
      const quadNorm: QuadCorners = [
        { x: q0.x, y: q0.y },
        { x: q1.x, y: q1.y },
        { x: q2.x, y: q2.y },
        { x: q3.x, y: q3.y },
      ];
      try {
        return await runner.run(
          { ...request, srcRgba: srcCopy, quadNorm },
          { transfer: [srcCopy.buffer], onProgress: runOptions?.onProgress },
        );
      } catch (err: unknown) {
        if (err instanceof WorkerRunnerError) {
          const code: ScanEngineErrorCode =
            err.code === 'WORKER_CANCELLED' || err.code === 'WORKER_DISPOSED'
              ? 'CANCELLED'
              : /quad|corner|convex|collinear|degenerate/i.test(err.message)
                ? 'INVALID_QUAD'
                : 'PROCESS_FAILED';
          throw new ScanEngineError(code, err.message);
        }
        throw new ScanEngineError(
          'PROCESS_FAILED',
          err instanceof Error ? err.message : 'Perspective scan processing failed.',
        );
      }
    },
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}

export function rotateRgbaClockwise90(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { readonly rgba: Uint8ClampedArray; readonly width: number; readonly height: number } {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const dstX = height - 1 - y;
    for (let x = 0; x < width; x += 1) {
      const s = (y * width + x) * 4;
      const d = (x * height + dstX) * 4;
      out[d] = rgba[s] ?? 0;
      out[d + 1] = rgba[s + 1] ?? 0;
      out[d + 2] = rgba[s + 2] ?? 0;
      out[d + 3] = rgba[s + 3] ?? 255;
    }
  }
  return { rgba: out, width: height, height: width };
}

export const decodePhotoFile = (file: Blob, device: DeviceProfile): Promise<DecodedRgbaImage> =>
  wrapError('DECODE_FAILED', 'Could not decode this photo.', async () => {
    const { decodeImageToRgba } = await import('@tools/engine-image');
    const maxEdge = device.isMobile ? 2400 : 3600;
    return decodeImageToRgba(file, {
      device,
      maxWidth: maxEdge,
      maxHeight: maxEdge,
      autoClampMobile: true,
    });
  });

export const encodeRgbaToCleanImage = (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  format: 'jpeg' | 'png',
  quality: number,
): Promise<EncodedImageResult> =>
  wrapError('EXPORT_FAILED', 'Could not encode scanned image.', async () => {
    const { encodeRgbaWithNativeCanvas } = await import('@tools/engine-image');
    return encodeRgbaWithNativeCanvas(rgba, width, height, format, quality);
  });

const PDF_PAGE_SIZES: Readonly<Record<'a4' | 'letter', readonly [number, number]>> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

function computePdfPageDimensionsPt(imgW: number, imgH: number, pageSize: ScanPdfPageSize) {
  if (pageSize === 'fit') {
    const [rawW, rawH] = [(imgW * 72) / 200, (imgH * 72) / 200];
    const longEdge = Math.max(rawW, rawH);
    const s = longEdge < 288 ? 288 / longEdge : longEdge > 1440 ? 1440 / longEdge : 1;
    return { pageW: Math.max(72, rawW * s), pageH: Math.max(72, rawH * s), margin: 0 };
  }
  const [shortPt, longPt] = PDF_PAGE_SIZES[pageSize];
  return imgW > imgH
    ? { pageW: longPt, pageH: shortPt, margin: 18 }
    : { pageW: shortPt, pageH: longPt, margin: 18 };
}

const makeExportResult = (
  bytes: Uint8Array,
  filename: string,
  mime: string,
  pageCount: number,
): ScanExportResult => ({
  blob: new Blob([toExactArrayBuffer(bytes)], { type: mime }),
  bytes,
  filename,
  mime,
  pageCount,
});

export async function exportScannedPdf(
  pages: readonly ExportableScanPage[],
  options: ExportScannedPdfOptions,
): Promise<ScanExportResult> {
  if (pages.length === 0) {
    throw new ScanEngineError('EXPORT_FAILED', 'Add at least one page before exporting.');
  }
  const { buildPdfFromImages } = await import('@tools/engine-pdf');
  const pageInputs = pages.map((p) => {
    const { pageW, pageH, margin } = computePdfPageDimensionsPt(
      p.width,
      p.height,
      options.pageSize,
    );
    return {
      bytes: p.bytes,
      mime: p.mime,
      pageWidthPt: pageW,
      pageHeightPt: pageH,
      marginPt: margin,
      imageWidth: p.width,
      imageHeight: p.height,
    };
  });

  try {
    const bytes = await buildPdfFromImages(pageInputs, {
      shouldCancel: options.shouldCancel,
      onProgress: options.onProgress,
      useObjectStreams: true,
    });
    return makeExportResult(
      bytes,
      options.filename ?? 'scanned-document.pdf',
      'application/pdf',
      pages.length,
    );
  } catch (err: unknown) {
    if (options.shouldCancel?.()) throw new ScanEngineError('CANCELLED', 'PDF export cancelled.');
    throw err;
  }
}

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
    if (!first) throw new ScanEngineError('EXPORT_FAILED', 'Missing scanned page.');
    options.onProgress?.(100);
    return makeExportResult(first.bytes, `scan-page-01.${ext}`, mime, 1);
  }
  if (options.shouldCancel?.()) throw new ScanEngineError('CANCELLED', 'Image export cancelled.');

  const zipBlob = await downloadZip(
    pages.map((p, i) => ({
      name: `scan-page-${String(i + 1).padStart(2, '0')}.${ext}`,
      input: p.bytes,
    })),
  ).blob();
  const bytes = new Uint8Array(await zipBlob.arrayBuffer());
  options.onProgress?.(100);
  return makeExportResult(bytes, 'scanned-pages.zip', 'application/zip', pages.length);
}
