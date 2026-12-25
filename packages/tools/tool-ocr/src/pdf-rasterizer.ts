import { releaseCanvas, type NormalizedBox, type QuarterTurnDegrees } from '@suite/core';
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

function classifyPdfError(error: unknown): OcrEngineError {
  if (error instanceof OcrEngineError) {
    return error;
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

  const { createEphemeralPdfSession } = await import('@suite/engine-pdf');
  const session = await createEphemeralPdfSession(options.signal);
  try {
    const doc = await session.openDocument(bytes).promise;
    return { pageCount: doc.numPages };
  } catch (error: unknown) {
    throw classifyPdfError(error);
  } finally {
    await session.destroy();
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

  const { computePdfThumbnailScale, createEphemeralPdfSession } = await import('@suite/engine-pdf');
  const session = await createEphemeralPdfSession(options.signal);
  const canvas = document.createElement('canvas');

  try {
    const doc = await session.openDocument(bytes).promise;
    const clampedPage = Math.max(1, Math.min(doc.numPages, pageNumber));
    const page = await doc.getPage(clampedPage);

    try {
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = computePdfThumbnailScale(
        baseViewport.width,
        baseViewport.height,
        options.maxPixels ?? 1_500_000,
      );
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not acquire 2D canvas context for PDF preview.');
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvas, canvasContext: ctx, viewport }).promise;

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((out) => {
          if (out) resolve(out);
          else reject(new Error('Could not encode PDF page preview.'));
        }, 'image/png');
      });

      return { blob, width: canvas.width, height: canvas.height };
    } finally {
      page.cleanup();
    }
  } catch (error: unknown) {
    throw classifyPdfError(error);
  } finally {
    releaseCanvas(canvas);
    await session.destroy();
  }
}

/**
 * Sequentially (`concurrency = 1`) renders selected PDF pages at 200 DPI (clamped <= 16 MP
 * on mobile), applies optional rotation/crop/grayscale preprocessing, invokes `onPage`,
 * and immediately zeroes each canvas before moving to the next page.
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

  const { computePdfRasterScale, createEphemeralPdfSession } = await import('@suite/engine-pdf');
  const session = await createEphemeralPdfSession(options.signal);

  try {
    let doc;
    try {
      doc = await session.openDocument(bytes).promise;
    } catch (error: unknown) {
      throw classifyPdfError(error);
    }
    const total = pageNumbers.length;

    for (let i = 0; i < total; i++) {
      if (options.signal?.aborted) {
        throw new OcrEngineError('CANCELLED', 'PDF OCR cancelled.');
      }
      const pageNumber = pageNumbers[i];
      if (!pageNumber || pageNumber < 1 || pageNumber > doc.numPages) {
        continue;
      }

      let bitmap: PreparedOcrBitmap;
      try {
        const page = await doc.getPage(pageNumber);
        const renderCanvas = document.createElement('canvas');

        try {
          const baseViewport = page.getViewport({ scale: 1 });
          const scale = computePdfRasterScale(
            baseViewport.width,
            baseViewport.height,
            options.isMobile,
            options.targetDpi ?? PDF_OCR_TARGET_DPI,
          );
          const viewport = page.getViewport({ scale });
          renderCanvas.width = Math.max(1, Math.round(viewport.width));
          renderCanvas.height = Math.max(1, Math.round(viewport.height));

          const ctx = renderCanvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            throw new Error('Could not acquire 2D canvas context for PDF rasterization.');
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, renderCanvas.width, renderCanvas.height);

          await page.render({ canvas: renderCanvas, canvasContext: ctx, viewport }).promise;

          bitmap = renderSourceToOcrRgba(renderCanvas, {
            rotation: options.rotation,
            cropRect: options.cropRect,
            grayscaleContrast: options.grayscaleContrast,
            isMobile: options.isMobile,
          });
        } finally {
          releaseCanvas(renderCanvas);
          page.cleanup();
        }
      } catch (error: unknown) {
        throw classifyPdfError(error);
      }

      // Invoke onPage outside classifyPdfError so OCR/worker errors are not misclassified as invalid PDF.
      await onPage(pageNumber, bitmap, i, total);
    }
  } finally {
    await session.destroy();
  }
}
