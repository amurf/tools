import type * as PdfJsNs from 'pdfjs-dist/legacy/build/pdf.mjs';

export const PDF_MAX_THUMBNAIL_PIXELS = 500_000; // <= 0.5 MP per SPEC §2.1 & §5.1
export const PDF_MOBILE_MAX_RASTER_PIXELS = 16_000_000; // <= 16 MP mobile Safari safety ceiling

export type PdfJsModule = typeof PdfJsNs;
export type PdfJsDocumentLoadingTask = ReturnType<PdfJsModule['getDocument']>;

export interface EphemeralPdfSession {
  readonly openDocument: (bytes: Uint8Array) => PdfJsDocumentLoadingTask;
  readonly destroy: () => Promise<void>;
}

export function computePdfThumbnailScale(
  pageWidthPt: number,
  pageHeightPt: number,
  maxPixels = PDF_MAX_THUMBNAIL_PIXELS,
): number {
  const area = Math.max(1, pageWidthPt * pageHeightPt);
  const maxScaleForArea = Math.sqrt(maxPixels / area);
  return Math.max(0.15, Math.min(1.0, maxScaleForArea));
}

export function computePdfPreviewScale(
  pageWidthPt: number,
  pageHeightPt: number,
  maxWidthPx = 1120,
  maxPixels = PDF_MOBILE_MAX_RASTER_PIXELS,
): number {
  const desiredScale = Math.min(2.2, Math.max(1.0, maxWidthPx / Math.max(1, pageWidthPt)));
  const area = Math.max(1, pageWidthPt * pageHeightPt);
  const maxAreaScale = Math.sqrt(maxPixels / area);
  return Math.max(0.1, Math.min(desiredScale, maxAreaScale));
}

export function computePdfRasterScale(
  pageWidthPt: number,
  pageHeightPt: number,
  isMobile: boolean,
  targetDpi = 150,
): number {
  const desiredScale = targetDpi / 72;
  if (!isMobile) {
    return desiredScale;
  }
  const area = Math.max(1, pageWidthPt * pageHeightPt);
  const maxMobileScale = Math.sqrt(PDF_MOBILE_MAX_RASTER_PIXELS / area);
  return Math.max(0.5, Math.min(desiredScale, maxMobileScale));
}

/**
 * Lazily loads `pdfjs-dist` legacy build and configures its self-hosted worker bundle URL.
 */
export async function loadPdfJs(): Promise<PdfJsModule> {
  const [pdfjs, workerMod] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  return pdfjs;
}

/**
 * Creates an ephemeral `pdfjs-dist` worker session that copies input buffers (preventing
 * detached caller ArrayBuffers), aborts cleanly via `AbortSignal`, and terminates its Worker
 * immediately on `destroy()`.
 */
export async function createEphemeralPdfSession(
  signal?: AbortSignal,
): Promise<EphemeralPdfSession> {
  const pdfjs = await loadPdfJs();
  const worker = new pdfjs.PDFWorker();
  const onAbort = (): void => {
    worker.destroy();
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const tasks: PdfJsDocumentLoadingTask[] = [];

  function openDocument(bytes: Uint8Array): PdfJsDocumentLoadingTask {
    const dataCopy = new Uint8Array(bytes.byteLength);
    dataCopy.set(bytes);
    const task = pdfjs.getDocument({ data: dataCopy, worker, useSystemFonts: true });
    tasks.push(task);
    return task;
  }

  async function destroy(): Promise<void> {
    signal?.removeEventListener('abort', onAbort);
    for (const task of tasks) {
      await task.destroy().catch(() => undefined);
    }
    tasks.length = 0;
    worker.destroy();
  }

  return { openDocument, destroy };
}
