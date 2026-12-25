import type { NormalizedBox, QuarterTurnDegrees } from '@suite/core';
import type { PdfEngineError } from '@suite/engine-pdf';
import { renderSourceToOcrRgba, type PreparedOcrBitmap } from './image-preprocess.ts';
import { OcrEngineError } from './ocr-runner.ts';

export const PDF_OCR_TARGET_DPI = 200;

export interface InspectPdfResult {
  readonly pageCount: number;
}

export interface PdfRasterizePageOptions {
  readonly signal?: AbortSignal;
  readonly isMobile: boolean;
  readonly targetDpi?: number;
  readonly rotation: QuarterTurnDegrees;
  readonly cropRect: NormalizedBox | null;
  readonly grayscaleContrast: boolean;
}

function isPdfEngineError(error: unknown): error is PdfEngineError {
  return error instanceof Error && error.name === 'PdfEngineError' && 'code' in error;
}

function mapPdfError(error: unknown): OcrEngineError {
  if (error instanceof OcrEngineError) {
    return error;
  }
  if (isPdfEngineError(error)) {
    if (error.code === 'ENCRYPTED_PDF') {
      return new OcrEngineError(
        'ENCRYPTED_PDF',
        'This PDF is password-protected or encrypted. Unlock it before running OCR.',
      );
    }
    if (error.code === 'CANCELLED') {
      return new OcrEngineError('CANCELLED', 'PDF rendering cancelled.');
    }
    return new OcrEngineError(
      'PROCESSING_FAILED',
      'Could not open this PDF locally. Ensure the file is a valid PDF.',
    );
  }
  const msg = error instanceof Error ? error.message : String(error);
  if (/password|encrypted/i.test(msg)) {
    return new OcrEngineError(
      'ENCRYPTED_PDF',
      'This PDF is password-protected or encrypted. Unlock it before running OCR.',
    );
  }
  if (/abort|cancel/i.test(msg)) {
    return new OcrEngineError('CANCELLED', 'PDF rendering cancelled.');
  }
  return new OcrEngineError(
    'PROCESSING_FAILED',
    'Could not open this PDF locally. Ensure the file is a valid PDF.',
  );
}

/**
 * Lazily inspects a PDF's page count via `@suite/engine-pdf` and tears down
 * the ephemeral PDF.js worker immediately.
 */
export async function inspectPdfForOcr(
  bytes: Uint8Array,
  options: { readonly signal?: AbortSignal } = {},
): Promise<InspectPdfResult> {
  if (options.signal?.aborted) {
    throw new OcrEngineError('CANCELLED', 'PDF inspection cancelled.');
  }

  const { inspectPdfPageCount } = await import('@suite/engine-pdf');
  try {
    const pageCount = await inspectPdfPageCount(bytes, { signal: options.signal });
    return { pageCount };
  } catch (error: unknown) {
    throw mapPdfError(error);
  }
}

/**
 * Renders a single PDF page to a preview PNG Blob for the interactive Region Crop stage,
 * releasing the temporary `<canvas>` and PDF worker immediately.
 */
export async function renderPdfPagePreviewBlob(
  bytes: Uint8Array,
  pageNumber: number,
  options: { readonly signal?: AbortSignal; readonly maxPixels?: number } = {},
): Promise<{ readonly blob: Blob; readonly width: number; readonly height: number }> {
  if (options.signal?.aborted) {
    throw new OcrEngineError('CANCELLED', 'PDF preview cancelled.');
  }

  const { renderPdfPageToBlob } = await import('@suite/engine-pdf');
  try {
    const rendered = await renderPdfPageToBlob(bytes, pageNumber, {
      maxPixels: options.maxPixels ?? 1_500_000,
      background: '#ffffff',
      mime: 'image/png',
      clampPage: true,
      signal: options.signal,
    });
    if (!rendered) {
      if (options.signal?.aborted) {
        throw new OcrEngineError('CANCELLED', 'PDF preview cancelled.');
      }
      throw new OcrEngineError('PROCESSING_FAILED', 'Could not encode PDF page preview.');
    }
    return rendered;
  } catch (error: unknown) {
    throw mapPdfError(error);
  }
}

/**
 * Sequentially (`concurrency = 1`) renders selected PDF pages at 200 DPI (clamped <= 16 MP
 * on mobile) via `@suite/engine-pdf`, applies optional rotation/crop/grayscale preprocessing,
 * and invokes `onPage` outside PDF error mapping so OCR/worker failures propagate verbatim.
 */
export async function rasterizePdfPagesSequentially(
  bytes: Uint8Array,
  pageNumbers: readonly number[],
  options: PdfRasterizePageOptions,
  onPage: (
    pageNumber: number,
    bitmap: PreparedOcrBitmap,
    index: number,
    total: number,
  ) => Promise<void>,
): Promise<void> {
  if (options.signal?.aborted) {
    throw new OcrEngineError('CANCELLED', 'PDF OCR cancelled.');
  }

  const { forEachPdfPageRasterized } = await import('@suite/engine-pdf');
  try {
    await forEachPdfPageRasterized(
      bytes,
      pageNumbers,
      {
        signal: options.signal,
        isMobile: options.isMobile,
        targetDpi: options.targetDpi ?? PDF_OCR_TARGET_DPI,
        background: '#ffffff',
      },
      async (pageNumber, renderCanvas, index, total, releasePage) => {
        const bitmap = renderSourceToOcrRgba(renderCanvas, {
          rotation: options.rotation,
          cropRect: options.cropRect,
          grayscaleContrast: options.grayscaleContrast,
          isMobile: options.isMobile,
        });
        releasePage();
        await onPage(pageNumber, bitmap, index, total);
      },
    );
  } catch (error: unknown) {
    if (isPdfEngineError(error)) {
      throw mapPdfError(error);
    }
    throw error;
  }
}
