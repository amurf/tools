import type * as PdfJsNs from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  canvasToBlob,
  releaseCanvas,
  stripPngMetadata,
  toExactArrayBuffer,
  type QuarterTurnDegrees,
} from '@tools/core';

export const PDF_MAX_THUMBNAIL_PIXELS = 500_000; // <= 0.5 MP per SPEC §2.1 & §5.1
export const PDF_MOBILE_MAX_RASTER_PIXELS = 16_000_000; // <= 16 MP mobile Safari safety ceiling

export type PdfJsModule = typeof PdfJsNs;
export type PdfJsDocumentLoadingTask = ReturnType<PdfJsModule['getDocument']>;

export type PdfEngineErrorCode = 'ENCRYPTED_PDF' | 'INVALID_PDF' | 'CANCELLED' | 'RENDER_FAILED';

export class PdfEngineError extends Error {
  readonly code: PdfEngineErrorCode;

  constructor(code: PdfEngineErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PdfEngineError';
    this.code = code;
  }
}

export interface EphemeralPdfSession {
  readonly openDocument: (bytes: Uint8Array) => PdfJsDocumentLoadingTask;
  readonly destroy: () => Promise<void>;
}

export interface RenderPdfPageToBlobOptions {
  /** Additional clockwise rotation applied on top of the page's intrinsic `/Rotate`. */
  readonly extraRotation?: QuarterTurnDegrees;
  /** Explicit scale override; otherwise computed from `dpi`, `maxPixels`, or `maxWidthPx`. */
  readonly scale?: number;
  /** Preview max width in CSS pixels (clamped to <= 16 MP). Defaults to 1120 when no other sizing mode is set. */
  readonly maxWidthPx?: number;
  /** Maximum pixel area ceiling (uses thumbnail-style area scaling). */
  readonly maxPixels?: number;
  /** Render at a specific DPI (clamped <= 16 MP when `isMobile` is true). */
  readonly dpi?: number;
  /** Optional max longest edge cap applied after DPI scaling (e.g. interactive preview cap). */
  readonly maxEdgePx?: number;
  readonly isMobile?: boolean;
  /** Backdrop fill before `page.render()`. Defaults to `'#ffffff'`. */
  readonly background?: '#ffffff' | 'transparent';
  readonly mime?: 'image/png' | 'image/jpeg';
  readonly quality?: number;
  /** Clamp out-of-range page numbers into `[1, numPages]` instead of throwing. */
  readonly clampPage?: boolean;
  readonly signal?: AbortSignal;
}

export interface RenderedPdfPageBlob {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
}

export interface RenderPdfThumbnailsOptions {
  readonly maxPixels?: number;
  readonly quality?: number;
  readonly shouldCancel?: () => boolean;
  readonly signal?: AbortSignal;
}

export interface PdfRasterPageLike {
  readonly getViewport: (params: { readonly scale: number }) => {
    readonly width: number;
    readonly height: number;
  };
  readonly render: (params: {
    readonly canvas: HTMLCanvasElement;
    readonly canvasContext: CanvasRenderingContext2D;
    readonly scale: number;
    readonly background?: string;
  }) => { readonly promise: Promise<unknown> };
  readonly cleanup: () => void;
}

export interface PdfRasterSessionLike {
  readonly openDocument: (bytes: Uint8Array) => {
    readonly promise: Promise<{
      readonly numPages: number;
      readonly getPage: (pageNumber: number) => Promise<PdfRasterPageLike>;
    }>;
  };
  readonly destroy: () => Promise<void>;
}

export interface ForEachPdfPageRasterizedOptions {
  readonly isMobile: boolean;
  readonly targetDpi?: number;
  readonly background?: '#ffffff' | 'transparent';
  readonly signal?: AbortSignal;
  /** Optional session factory override (for unit tests). */
  readonly createSession?: (signal?: AbortSignal) => Promise<PdfRasterSessionLike>;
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
  const safeW = Math.max(1, pageWidthPt);
  const safeH = Math.max(1, pageHeightPt);
  const rawWidth = Math.max(1, Math.round(safeW * desiredScale));
  const rawHeight = Math.max(1, Math.round(safeH * desiredScale));
  if (rawWidth * rawHeight <= PDF_MOBILE_MAX_RASTER_PIXELS) {
    return desiredScale;
  }
  const areaFactor = Math.sqrt(PDF_MOBILE_MAX_RASTER_PIXELS / (rawWidth * rawHeight));
  const clampedScale = desiredScale * areaFactor;
  let width = Math.max(1, Math.floor(safeW * clampedScale));
  let height = Math.max(1, Math.floor(safeH * clampedScale));
  while (width * height > PDF_MOBILE_MAX_RASTER_PIXELS) {
    if (width >= height && width > 1) width -= 1;
    else if (height > 1) height -= 1;
    else break;
  }
  return Math.min(width / safeW, height / safeH);
}

/**
 * Maps `pdfjs-dist` exceptions and AbortSignals into typed `PdfEngineError` instances.
 */
export function classifyPdfJsError(error: unknown, signal?: AbortSignal): PdfEngineError {
  if (error instanceof PdfEngineError) {
    return error;
  }
  if (signal?.aborted) {
    return new PdfEngineError('CANCELLED', 'PDF operation cancelled.', { cause: error });
  }
  const name = error instanceof Error ? error.name : '';
  const msg = error instanceof Error ? error.message : String(error);

  if (name === 'PasswordException' || /password|encrypt/i.test(msg)) {
    return new PdfEngineError(
      'ENCRYPTED_PDF',
      'This PDF is password-protected or encrypted. Remove encryption before opening it locally.',
      { cause: error },
    );
  }
  if (
    name === 'AbortError' ||
    name === 'RenderingCancelledException' ||
    /abort|cancel/i.test(msg)
  ) {
    return new PdfEngineError('CANCELLED', 'PDF operation cancelled.', { cause: error });
  }
  if (name === 'InvalidPDFException' || /invalid pdf|missing pdf|corrupt/i.test(msg)) {
    return new PdfEngineError(
      'INVALID_PDF',
      'Could not open this PDF locally. Ensure the file is a valid PDF.',
      { cause: error },
    );
  }
  return new PdfEngineError(
    'RENDER_FAILED',
    'Could not render this PDF locally. Ensure the file is a valid PDF.',
    { cause: error },
  );
}

/**
 * Lazily loads `pdfjs-dist` legacy build and configures its self-hosted worker bundle URL.
 */
export async function loadPdfJs(): Promise<PdfJsModule> {
  const [pdfjs, workerMod] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  if (typeof Worker !== 'undefined') {
    pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  }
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
    const initParams: Parameters<PdfJsModule['getDocument']>[0] & {
      readonly isEvalSupported: boolean;
    } = {
      data: dataCopy,
      worker,
      useSystemFonts: true,
      isEvalSupported: false,
    };
    const task = pdfjs.getDocument(initParams);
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

function resolvePageRenderScale(
  baseWidth: number,
  baseHeight: number,
  options: RenderPdfPageToBlobOptions,
): number {
  let scale: number;
  if (options.scale !== undefined) {
    scale = options.scale;
  } else if (options.dpi !== undefined) {
    scale = computePdfRasterScale(baseWidth, baseHeight, options.isMobile ?? false, options.dpi);
  } else if (options.maxPixels !== undefined) {
    scale = computePdfThumbnailScale(baseWidth, baseHeight, options.maxPixels);
  } else {
    scale = computePdfPreviewScale(
      baseWidth,
      baseHeight,
      options.maxWidthPx ?? 1120,
      PDF_MOBILE_MAX_RASTER_PIXELS,
    );
  }

  if (options.maxEdgePx !== undefined && options.maxEdgePx > 0) {
    const longest = Math.max(1, baseWidth * scale, baseHeight * scale);
    if (longest > options.maxEdgePx) {
      scale = Math.max(0.25, scale * (options.maxEdgePx / longest));
    }
  }

  return scale;
}

function prepareCanvasBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  background: '#ffffff' | 'transparent',
): void {
  if (background === 'transparent') {
    ctx.clearRect(0, 0, width, height);
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
}

/**
 * Inspects a PDF's page count via an ephemeral `pdfjs-dist` worker and tears it down immediately.
 * Throws typed `PdfEngineError` (`ENCRYPTED_PDF`, `INVALID_PDF`, `CANCELLED`).
 */
export async function inspectPdfPageCount(
  bytes: Uint8Array,
  options: { readonly signal?: AbortSignal } = {},
): Promise<number> {
  if (options.signal?.aborted) {
    throw new PdfEngineError('CANCELLED', 'PDF inspection cancelled.');
  }

  const session = await createEphemeralPdfSession(options.signal);
  try {
    const doc = await session.openDocument(bytes).promise;
    return doc.numPages;
  } catch (error: unknown) {
    throw classifyPdfJsError(error, options.signal);
  } finally {
    await session.destroy();
  }
}

/**
 * Renders a single 1-based PDF page to a PNG or JPEG `Blob` via an ephemeral `pdfjs-dist` worker.
 * Defaults to a `#ffffff` backdrop (with explicit opt-in `'transparent'`), clamps to <= 16 MP on
 * mobile, and immediately zeroes the temporary `<canvas>` and terminates the Worker in `finally`.
 */
export async function renderPdfPageToBlob(
  pdfBytes: Uint8Array,
  pageNumber: number,
  options: RenderPdfPageToBlobOptions = {},
): Promise<RenderedPdfPageBlob | null> {
  if (typeof document === 'undefined') return null;
  if (options.signal?.aborted) {
    throw new PdfEngineError('CANCELLED', 'PDF rendering cancelled.');
  }

  const background = options.background ?? '#ffffff';
  const mime = options.mime ?? 'image/png';
  const session = await createEphemeralPdfSession(options.signal);
  const canvas = document.createElement('canvas');

  try {
    const doc = await session.openDocument(pdfBytes).promise;
    if (options.signal?.aborted || doc.numPages < 1) return null;

    const targetPage = options.clampPage
      ? Math.max(1, Math.min(doc.numPages, pageNumber))
      : pageNumber;
    const page = await doc.getPage(targetPage);

    try {
      const rotation =
        options.extraRotation !== undefined
          ? (page.rotate + options.extraRotation) % 360
          : undefined;
      const baseVp =
        rotation !== undefined
          ? page.getViewport({ scale: 1, rotation })
          : page.getViewport({ scale: 1 });
      const scale = resolvePageRenderScale(baseVp.width, baseVp.height, options);
      const viewport =
        rotation !== undefined
          ? page.getViewport({ scale, rotation })
          : page.getViewport({ scale });

      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      prepareCanvasBackdrop(ctx, canvas.width, canvas.height, background);
      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
        background: background === 'transparent' ? 'rgba(0,0,0,0)' : '#ffffff',
      }).promise;

      if (options.signal?.aborted) return null;

      const rawBlob = await canvasToBlob(
        canvas,
        mime,
        mime === 'image/jpeg' ? options.quality : undefined,
      );
      if (!rawBlob) return null;

      const blob =
        mime === 'image/png'
          ? new Blob(
              [toExactArrayBuffer(stripPngMetadata(new Uint8Array(await rawBlob.arrayBuffer())))],
              { type: 'image/png' },
            )
          : rawBlob;

      return { blob, width: canvas.width, height: canvas.height };
    } finally {
      page.cleanup();
    }
  } catch (error: unknown) {
    throw classifyPdfJsError(error, options.signal);
  } finally {
    releaseCanvas(canvas);
    await session.destroy();
  }
}

async function renderThumbnailPage(
  page: Awaited<
    ReturnType<Awaited<ReturnType<EphemeralPdfSession['openDocument']>['promise']>['getPage']>
  >,
  maxPixels: number,
  quality: number,
): Promise<Blob | null> {
  const baseVp = page.getViewport({ scale: 1 });
  const scale = computePdfThumbnailScale(baseVp.width, baseVp.height, maxPixels);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    prepareCanvasBackdrop(ctx, canvas.width, canvas.height, '#ffffff');
    await page.render({ canvas, canvasContext: ctx, viewport, background: '#ffffff' }).promise;
    return await canvasToBlob(canvas, 'image/jpeg', quality);
  } finally {
    releaseCanvas(canvas);
    page.cleanup();
  }
}

/**
 * Renders 0-based page thumbnails sequentially (`concurrency = 1`, `<= 0.5 MP` each, `#ffffff`
 * backdrop) using an ephemeral `pdfjs-dist` worker that terminates immediately in `finally`.
 */
export async function renderPdfThumbnailsSequential(
  pdfBytes: Uint8Array,
  pageIndices: readonly number[],
  onThumbnail: (pageIndex: number, blob: Blob) => void,
  options: RenderPdfThumbnailsOptions = {},
): Promise<void> {
  const session = await createEphemeralPdfSession(options.signal);
  try {
    const pdf = await session.openDocument(pdfBytes).promise;
    for (const pageIndex of pageIndices) {
      if (options.shouldCancel?.() || options.signal?.aborted) break;
      const page = await pdf.getPage(pageIndex + 1);
      const blob = await renderThumbnailPage(
        page,
        options.maxPixels ?? PDF_MAX_THUMBNAIL_PIXELS,
        options.quality ?? 0.78,
      );
      if (blob && !options.shouldCancel?.() && !options.signal?.aborted) {
        onThumbnail(pageIndex, blob);
      }
    }
  } finally {
    await session.destroy();
  }
}

function adaptEphemeralPdfSession(session: EphemeralPdfSession): PdfRasterSessionLike {
  return {
    openDocument(bytes) {
      const task = session.openDocument(bytes);
      return {
        promise: task.promise.then((pdf) => ({
          numPages: pdf.numPages,
          async getPage(pageNumber: number): Promise<PdfRasterPageLike> {
            const page = await pdf.getPage(pageNumber);
            return {
              getViewport: (params) => page.getViewport(params),
              render: ({ canvas, canvasContext, scale, background }) => {
                const viewport = page.getViewport({ scale });
                return page.render({ canvas, canvasContext, viewport, background });
              },
              cleanup: () => page.cleanup(),
            };
          },
        })),
      };
    },
    destroy: () => session.destroy(),
  };
}

/**
 * Sequentially (`concurrency = 1`) renders selected 1-based PDF pages to an ephemeral `<canvas>`
 * at `targetDpi` (clamped `<= 16 MP` on mobile, `#ffffff` default backdrop) and invokes `onPage`.
 * PDF load/render errors are classified into `PdfEngineError` separately from `onPage` errors so
 * downstream caller/worker exceptions are never misclassified as invalid PDFs.
 */
export async function forEachPdfPageRasterized(
  bytes: Uint8Array,
  pageNumbers: readonly number[],
  options: ForEachPdfPageRasterizedOptions,
  onPage: (
    pageNumber: number,
    canvas: HTMLCanvasElement,
    index: number,
    total: number,
    releasePage: () => void,
  ) => Promise<void> | void,
): Promise<void> {
  if (options.signal?.aborted) {
    throw new PdfEngineError('CANCELLED', 'PDF rasterization cancelled.');
  }

  const background = options.background ?? '#ffffff';
  const session: PdfRasterSessionLike = options.createSession
    ? await options.createSession(options.signal)
    : adaptEphemeralPdfSession(await createEphemeralPdfSession(options.signal));

  try {
    let doc: {
      readonly numPages: number;
      readonly getPage: (pageNumber: number) => Promise<PdfRasterPageLike>;
    };
    try {
      doc = await session.openDocument(bytes).promise;
    } catch (error: unknown) {
      throw classifyPdfJsError(error, options.signal);
    }

    const total = pageNumbers.length;
    for (let i = 0; i < total; i += 1) {
      if (options.signal?.aborted) {
        throw new PdfEngineError('CANCELLED', 'PDF rasterization cancelled.');
      }
      const pageNumber = pageNumbers[i];
      if (!pageNumber || pageNumber < 1 || pageNumber > doc.numPages) {
        continue;
      }

      const renderCanvas = document.createElement('canvas');
      let pageCleanup: (() => void) | null = null;
      let pageReleased = false;
      const releasePage = (): void => {
        if (pageReleased) return;
        pageReleased = true;
        releaseCanvas(renderCanvas);
        pageCleanup?.();
      };
      try {
        try {
          const page = await doc.getPage(pageNumber);
          pageCleanup = () => page.cleanup();

          const baseViewport = page.getViewport({ scale: 1 });
          const scale = computePdfRasterScale(
            baseViewport.width,
            baseViewport.height,
            options.isMobile,
            options.targetDpi ?? 150,
          );
          const viewport = page.getViewport({ scale });
          renderCanvas.width = Math.max(1, Math.round(viewport.width));
          renderCanvas.height = Math.max(1, Math.round(viewport.height));

          const ctx = renderCanvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            throw new PdfEngineError(
              'RENDER_FAILED',
              'Could not acquire 2D canvas context for PDF rasterization.',
            );
          }

          prepareCanvasBackdrop(ctx, renderCanvas.width, renderCanvas.height, background);
          await page.render({
            canvas: renderCanvas,
            canvasContext: ctx,
            scale,
            background: background === 'transparent' ? 'rgba(0,0,0,0)' : '#ffffff',
          }).promise;
        } catch (error: unknown) {
          throw classifyPdfJsError(error, options.signal);
        }

        // Invoke caller outside classifyPdfJsError so downstream exceptions propagate verbatim.
        // Callers performing long async work (e.g., OCR WASM) can call releasePage() immediately
        // after extracting pixels so the full-resolution PDF canvas is freed before inference.
        await onPage(pageNumber, renderCanvas, i, total, releasePage);
      } finally {
        releasePage();
      }
    }
  } finally {
    await session.destroy();
  }
}

export interface PdfInspectedPageMeta {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly rotation: 0 | 90 | 180 | 270;
}

export interface PdfInspectSessionLike {
  readonly openDocument: (bytes: Uint8Array) => {
    readonly promise: ReturnType<EphemeralPdfSession['openDocument']>['promise'];
  };
  readonly destroy: () => Promise<void>;
}

export interface InspectPdfPagesAndThumbnailsCallbacks {
  readonly onMeta: (pages: readonly PdfInspectedPageMeta[]) => void;
  readonly onThumbnail: (pageNumber: number, blob: Blob) => void;
}

export interface InspectPdfPagesAndThumbnailsOptions {
  readonly signal?: AbortSignal;
  readonly shouldCancel?: () => boolean;
  readonly maxPixels?: number;
  readonly quality?: number;
  readonly createSession?: (signal?: AbortSignal) => Promise<PdfInspectSessionLike>;
}

function normalizeQuarterTurnDegrees(raw: number): 0 | 90 | 180 | 270 {
  const normalized = (((Math.round(raw / 90) * 90) % 360) + 360) % 360;
  if (normalized === 90 || normalized === 180 || normalized === 270) {
    return normalized;
  }
  return 0;
}

/**
 * Inspects a PDF's page count, unrotated dimensions, and `/Rotate` angles, then sequentially
 * streams `<= 0.5 MP` JPEG thumbnails (`concurrency = 1`) through one ephemeral `pdfjs-dist` worker.
 */
export async function inspectPdfPagesAndThumbnails(
  pdfBytes: Uint8Array,
  callbacks: InspectPdfPagesAndThumbnailsCallbacks,
  options: InspectPdfPagesAndThumbnailsOptions = {},
): Promise<readonly PdfInspectedPageMeta[]> {
  const session = await (options.createSession ?? createEphemeralPdfSession)(options.signal);

  try {
    const pdf = await session.openDocument(pdfBytes).promise;
    const metas: PdfInspectedPageMeta[] = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      if (options.shouldCancel?.() || options.signal?.aborted) {
        throw new PdfEngineError('CANCELLED', 'PDF loading cancelled.');
      }
      const page = await pdf.getPage(pageNumber);
      try {
        const rotation = normalizeQuarterTurnDegrees(page.rotate);
        const unrotatedVp = page.getViewport({ scale: 1, rotation: 0 });
        metas.push({
          pageNumber,
          widthPt: unrotatedVp.width,
          heightPt: unrotatedVp.height,
          rotation,
        });
      } finally {
        page.cleanup();
      }
    }

    callbacks.onMeta(metas);

    for (const meta of metas) {
      if (options.shouldCancel?.() || options.signal?.aborted) break;
      const page = await pdf.getPage(meta.pageNumber);
      const blob = await renderThumbnailPage(
        page,
        options.maxPixels ?? PDF_MAX_THUMBNAIL_PIXELS,
        options.quality ?? 0.8,
      );
      if (blob && !options.shouldCancel?.() && !options.signal?.aborted) {
        callbacks.onThumbnail(meta.pageNumber, blob);
      }
    }

    return metas;
  } catch (error: unknown) {
    throw classifyPdfJsError(error, options.signal);
  } finally {
    await session.destroy();
  }
}

export interface RasterizePdfPageRenderOptions {
  readonly extraRotation?: number;
  readonly isMobile: boolean;
  readonly dpi: number;
  readonly background?: '#ffffff' | 'transparent';
  readonly signal?: AbortSignal;
}

export interface RasterizedPdfCanvasContext {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly baseWidthPt: number;
  readonly baseHeightPt: number;
  readonly wasClamped: boolean;
}

export interface MultiDocPdfRasterizer {
  readonly withRasterizedPage: <T>(
    docKey: string,
    pdfBytes: Uint8Array,
    pageNumber: number,
    options: RasterizePdfPageRenderOptions,
    consumer: (rendered: RasterizedPdfCanvasContext) => Promise<T> | T,
  ) => Promise<T>;
  readonly cleanup: () => Promise<void>;
}

/**
 * Ephemeral multi-document PDF rasterizer backed by one `pdfjs-dist` worker session.
 * Handles document caching, mobile clamping, backdrop fill, canvas zeroing, and `page.cleanup()`.
 */
export async function createMultiDocPdfRasterizer(
  signal?: AbortSignal,
): Promise<MultiDocPdfRasterizer> {
  const session = await createEphemeralPdfSession(signal);
  type OpenedPdf = Awaited<ReturnType<typeof session.openDocument>['promise']>;
  const openedDocs = new Map<string, OpenedPdf>();

  async function withRasterizedPage<T>(
    docKey: string,
    pdfBytes: Uint8Array,
    pageNumber: number,
    options: RasterizePdfPageRenderOptions,
    consumer: (rendered: RasterizedPdfCanvasContext) => Promise<T> | T,
  ): Promise<T> {
    if (options.signal?.aborted) {
      throw new PdfEngineError('CANCELLED', 'PDF rasterization cancelled.');
    }

    let doc = openedDocs.get(docKey);
    if (!doc) {
      doc = await session.openDocument(pdfBytes).promise;
      openedDocs.set(docKey, doc);
    }

    const page = await doc.getPage(pageNumber);
    const totalRotation =
      options.extraRotation !== undefined
        ? (page.rotate + options.extraRotation) % 360
        : page.rotate;
    const baseVp = page.getViewport({ scale: 1, rotation: totalRotation });
    const rawScale = options.dpi / 72;
    const scale = computePdfRasterScale(baseVp.width, baseVp.height, options.isMobile, options.dpi);
    const wasClamped = scale < rawScale - 1e-6;
    const viewport = page.getViewport({ scale, rotation: totalRotation });
    const background = options.background ?? '#ffffff';

    const canvas = document.createElement('canvas');
    let width = Math.max(1, wasClamped ? Math.floor(viewport.width) : Math.round(viewport.width));
    let height = Math.max(
      1,
      wasClamped ? Math.floor(viewport.height) : Math.round(viewport.height),
    );
    if (options.isMobile) {
      while (width * height > PDF_MOBILE_MAX_RASTER_PIXELS) {
        if (width >= height && width > 1) width -= 1;
        else if (height > 1) height -= 1;
        else break;
      }
    }
    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new PdfEngineError('RENDER_FAILED', 'Canvas 2D unavailable for PDF rasterization.');
      }
      prepareCanvasBackdrop(ctx, canvas.width, canvas.height, background);
      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
        background: background === 'transparent' ? 'rgba(0,0,0,0)' : '#ffffff',
      }).promise;

      if (options.signal?.aborted) {
        throw new PdfEngineError('CANCELLED', 'PDF rasterization cancelled.');
      }

      return await consumer({
        canvas,
        ctx,
        width: canvas.width,
        height: canvas.height,
        baseWidthPt: baseVp.width,
        baseHeightPt: baseVp.height,
        wasClamped,
      });
    } finally {
      releaseCanvas(canvas);
      page.cleanup();
    }
  }

  return {
    withRasterizedPage,
    async cleanup(): Promise<void> {
      openedDocs.clear();
      await session.destroy();
    },
  };
}
