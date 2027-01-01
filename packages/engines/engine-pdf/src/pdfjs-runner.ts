import type * as PdfJsNs from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  PdfEngineError,
  canvasToBlob,
  clampNumber,
  isRecord,
  releaseCanvas,
  stripPngMetadata,
  toExactArrayBuffer,
  type PdfEngineErrorCode,
  type QuarterTurnDegrees,
} from '@tools/core';
import { normalizePdfRotation } from './geometry.ts';

export const PDF_MAX_THUMBNAIL_PIXELS = 500_000;
export const PDF_MOBILE_MAX_RASTER_PIXELS = 16_000_000;

export type PdfJsModule = typeof PdfJsNs;
export type PdfJsDocumentLoadingTask = ReturnType<PdfJsModule['getDocument']>;
type PdfBackground = '#ffffff' | 'transparent';
type Size2D = { readonly width: number; readonly height: number };
type RenderBase = { readonly background?: PdfBackground; readonly signal?: AbortSignal };
type CancelOpts = { readonly shouldCancel?: () => boolean; readonly signal?: AbortSignal };

export type PdfRenderPageLike = {
  readonly rotate?: number;
  readonly getViewport: (params: { readonly scale: number; readonly rotation?: number }) => Size2D;
  readonly render: (params: {
    readonly canvas: HTMLCanvasElement;
    readonly canvasContext: CanvasRenderingContext2D;
    readonly scale: number;
    readonly rotation?: number;
    readonly background?: string;
  }) => { readonly promise: Promise<unknown> };
  readonly cleanup: () => void;
};
export type PdfRenderDocumentLike = {
  readonly numPages: number;
  readonly getPage: (pageNumber: number) => Promise<PdfRenderPageLike>;
};
export type PdfRenderSession = {
  readonly openDocument: (bytes: Uint8Array) => {
    readonly promise: Promise<PdfRenderDocumentLike>;
  };
  readonly destroy: () => Promise<void>;
};
export type CreatePdfRenderSession = (signal?: AbortSignal) => Promise<PdfRenderSession>;

export type EphemeralPdfSession = {
  readonly openDocument: (bytes: Uint8Array) => PdfJsDocumentLoadingTask;
  readonly destroy: () => Promise<void>;
};

export type RenderPdfPageToBlobOptions = RenderBase & {
  readonly extraRotation?: QuarterTurnDegrees;
  readonly scale?: number;
  readonly maxWidthPx?: number;
  readonly maxPixels?: number;
  readonly dpi?: number;
  readonly maxEdgePx?: number;
  readonly isMobile?: boolean;
  readonly mime?: 'image/png' | 'image/jpeg';
  readonly quality?: number;
  readonly clampPage?: boolean;
  readonly createSession?: CreatePdfRenderSession;
};
export type RenderedPdfPageBlob = Size2D & { readonly blob: Blob };
export type RenderPdfThumbnailsOptions = CancelOpts & {
  readonly maxPixels?: number;
  readonly quality?: number;
  readonly createSession?: CreatePdfRenderSession;
};
export type ForEachPdfPageRasterizedOptions = RenderBase & {
  readonly isMobile: boolean;
  readonly targetDpi?: number;
  readonly createSession?: CreatePdfRenderSession;
};
export type PdfInspectedPageMeta = {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly rotation: QuarterTurnDegrees;
};
export type InspectPdfPagesAndThumbnailsCallbacks = {
  readonly onMeta: (pages: readonly PdfInspectedPageMeta[]) => void;
  readonly onThumbnail: (pageNumber: number, blob: Blob) => void;
};
export type InspectPdfPagesAndThumbnailsOptions = RenderPdfThumbnailsOptions;
export type RasterizePdfPageRenderOptions = RenderBase & {
  readonly extraRotation?: number;
  readonly isMobile: boolean;
  readonly dpi: number;
};
export type RasterizedPdfCanvasContext = Size2D & {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly baseWidthPt: number;
  readonly baseHeightPt: number;
  readonly wasClamped: boolean;
};
export type MultiDocPdfRasterizer = {
  readonly withRasterizedPage: <T>(
    docKey: string,
    pdfBytes: Uint8Array,
    pageNumber: number,
    options: RasterizePdfPageRenderOptions,
    consumer: (rendered: RasterizedPdfCanvasContext) => Promise<T> | T,
  ) => Promise<T>;
  readonly cleanup: () => Promise<void>;
};

const MAX_MOBILE_PX = PDF_MOBILE_MAX_RASTER_PIXELS;
const posInt = (n: number): number => Math.max(1, Math.round(n));
const throwIfAborted = (signal?: AbortSignal, op = 'operation'): void => {
  if (signal?.aborted) throw new PdfEngineError('CANCELLED', `PDF ${op} cancelled.`);
};
const isCancelled = (o: CancelOpts): boolean =>
  Boolean(o.shouldCancel?.()) || Boolean(o.signal?.aborted);

function clampPixels(rawW: number, rawH: number, maxPx: number): Size2D {
  let [w, h] = [Math.max(1, rawW), Math.max(1, rawH)];
  while (w * h > maxPx && (w > 1 || h > 1)) {
    if (w >= h && w > 1) w -= 1;
    else h -= 1;
  }
  return { width: w, height: h };
}

export const computePdfThumbnailScale = (
  w: number,
  h: number,
  maxPx = PDF_MAX_THUMBNAIL_PIXELS,
): number => clampNumber(Math.sqrt(maxPx / Math.max(1, w * h)), 0.15, 1.0);

export const computePdfPreviewScale = (
  w: number,
  h: number,
  maxW = 1120,
  maxPx = MAX_MOBILE_PX,
): number =>
  Math.max(
    0.1,
    Math.min(clampNumber(maxW / Math.max(1, w), 1.0, 2.2), Math.sqrt(maxPx / Math.max(1, w * h))),
  );

export function computePdfRasterScale(w: number, h: number, isMobile: boolean, dpi = 150): number {
  const desired = dpi / 72;
  if (!isMobile) return desired;
  const [sw, sh] = [Math.max(1, w), Math.max(1, h)];
  const area = posInt(sw * desired) * posInt(sh * desired);
  if (area <= MAX_MOBILE_PX) return desired;
  const s = desired * Math.sqrt(MAX_MOBILE_PX / area);
  const { width, height } = clampPixels(Math.floor(sw * s), Math.floor(sh * s), MAX_MOBILE_PX);
  return Math.min(width / sw, height / sh);
}

export function classifyPdfJsError(error: unknown, signal?: AbortSignal): PdfEngineError {
  if (error instanceof PdfEngineError) return error;
  const err = (code: PdfEngineErrorCode, m: string): PdfEngineError =>
    new PdfEngineError(code, m, { cause: error });
  if (signal?.aborted) return err('CANCELLED', 'PDF operation cancelled.');
  const name = error instanceof Error ? error.name : '';
  const msg = error instanceof Error ? error.message : String(error);
  const numericCode = isRecord(error) && typeof error['code'] === 'number' ? error['code'] : null;
  if (
    name === 'PasswordException' ||
    numericCode === 1 ||
    numericCode === 2 ||
    /password|encrypt/i.test(msg)
  ) {
    return err(
      'ENCRYPTED_PDF',
      'This PDF is password-protected or encrypted. Remove encryption before opening it locally.',
    );
  }
  if (
    name === 'AbortError' ||
    name === 'AbortException' ||
    name === 'RenderingCancelledException' ||
    /abort|cancel/i.test(msg)
  ) {
    return err('CANCELLED', 'PDF operation cancelled.');
  }
  if (
    name === 'InvalidPDFException' ||
    name === 'FormatError' ||
    /invalid pdf|missing pdf|corrupt/i.test(msg)
  ) {
    return err('INVALID_PDF', 'Could not open this PDF locally. Ensure the file is a valid PDF.');
  }
  return err('RENDER_FAILED', 'Could not render this PDF locally. Ensure the file is a valid PDF.');
}

export async function loadPdfJs(): Promise<PdfJsModule> {
  const [pdfjs, workerMod] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  if (typeof Worker !== 'undefined') pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  return pdfjs;
}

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
  return {
    openDocument(bytes) {
      const params = Object.assign(
        { data: bytes.slice(), worker, useSystemFonts: true },
        { isEvalSupported: false },
      );
      const task = pdfjs.getDocument(params);
      tasks.push(task);
      return task;
    },
    async destroy() {
      signal?.removeEventListener('abort', onAbort);
      await Promise.all(tasks.splice(0).map((t) => t.destroy().catch(() => undefined)));
      worker.destroy();
    },
  };
}

async function openDefaultRenderSession(signal?: AbortSignal): Promise<PdfRenderSession> {
  const session = await createEphemeralPdfSession(signal);
  return {
    openDocument: (bytes) => ({
      promise: session.openDocument(bytes).promise.then((pdf) => ({
        numPages: pdf.numPages,
        async getPage(pageNumber) {
          const page = await pdf.getPage(pageNumber);
          return {
            rotate: page.rotate,
            getViewport: (params) => page.getViewport(params),
            render: ({ canvas, canvasContext, scale, rotation, background }) =>
              page.render({
                canvas,
                canvasContext,
                viewport: page.getViewport(
                  rotation !== undefined ? { scale, rotation } : { scale },
                ),
                background,
              }),
            cleanup: () => page.cleanup(),
          };
        },
      })),
    }),
    destroy: () => session.destroy(),
  };
}

async function withPdfSession<T>(
  signal: AbortSignal | undefined,
  fn: (session: PdfRenderSession) => Promise<T>,
  createSession?: CreatePdfRenderSession,
): Promise<T> {
  const session = await (createSession ?? openDefaultRenderSession)(signal);
  try {
    return await fn(session);
  } catch (error: unknown) {
    throw classifyPdfJsError(error, signal);
  } finally {
    await session.destroy();
  }
}

function initRenderCanvas(
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
  bg: PdfBackground,
  willRead = false,
): { ctx: CanvasRenderingContext2D; pdfBg: string } | null {
  [canvas.width, canvas.height] = [w, h];
  const ctx = canvas.getContext('2d', willRead ? { willReadFrequently: true } : undefined);
  if (!ctx) return null;
  if (bg === 'transparent') ctx.clearRect(0, 0, w, h);
  else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  return { ctx, pdfBg: bg === 'transparent' ? 'rgba(0,0,0,0)' : '#ffffff' };
}

async function withRenderedPdfPage<T>(
  page: PdfRenderPageLike,
  renderOpts: { readonly scale: number; readonly rotation?: number },
  vp: Size2D,
  bg: PdfBackground,
  fn: (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D | null) => Promise<T> | T,
  dims?: Size2D,
): Promise<T> {
  const canvas = document.createElement('canvas');
  try {
    const init = initRenderCanvas(
      canvas,
      dims?.width ?? posInt(vp.width),
      dims?.height ?? posInt(vp.height),
      bg,
    );
    if (init) {
      await page.render({
        canvas,
        canvasContext: init.ctx,
        scale: renderOpts.scale,
        rotation: renderOpts.rotation,
        background: init.pdfBg,
      }).promise;
    }
    return await fn(canvas, init?.ctx ?? null);
  } finally {
    releaseCanvas(canvas);
    page.cleanup();
  }
}

async function streamThumbnails(
  pdf: PdfRenderDocumentLike,
  pageNumbers: readonly number[],
  opts: RenderPdfThumbnailsOptions,
  defaultQ: number,
  onThumb: (pageNumber: number, blob: Blob) => void,
): Promise<void> {
  const [maxPx, q] = [opts.maxPixels ?? PDF_MAX_THUMBNAIL_PIXELS, opts.quality ?? defaultQ];
  for (const n of pageNumbers) {
    if (isCancelled(opts)) break;
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const scale = computePdfThumbnailScale(base.width, base.height, maxPx);
    const vp = page.getViewport({ scale });
    const blob = await withRenderedPdfPage(page, { scale }, vp, '#ffffff', (c, ctx) =>
      ctx ? canvasToBlob(c, 'image/jpeg', q) : null,
    );
    if (blob && !isCancelled(opts)) onThumb(n, blob);
  }
}

export async function inspectPdfPageCount(
  bytes: Uint8Array,
  opts: { readonly signal?: AbortSignal; readonly createSession?: CreatePdfRenderSession } = {},
): Promise<number> {
  throwIfAborted(opts.signal, 'inspection');
  return withPdfSession(
    opts.signal,
    async (s) => (await s.openDocument(bytes).promise).numPages,
    opts.createSession,
  );
}

export async function renderPdfPageToBlob(
  pdfBytes: Uint8Array,
  pageNumber: number,
  opts: RenderPdfPageToBlobOptions = {},
): Promise<RenderedPdfPageBlob | null> {
  if (typeof document === 'undefined') return null;
  throwIfAborted(opts.signal, 'rendering');
  const [bg, mime] = [opts.background ?? '#ffffff', opts.mime ?? 'image/png'];

  return withPdfSession(
    opts.signal,
    async (s) => {
      const doc = await s.openDocument(pdfBytes).promise;
      if (opts.signal?.aborted || doc.numPages < 1) return null;
      const page = await doc.getPage(
        opts.clampPage ? clampNumber(pageNumber, 1, doc.numPages) : pageNumber,
      );
      const pageRotate = page.rotate ?? 0;
      const rotation =
        opts.extraRotation !== undefined ? (pageRotate + opts.extraRotation) % 360 : undefined;
      const getVp = (scale: number): Size2D =>
        page.getViewport(rotation !== undefined ? { scale, rotation } : { scale });
      const base = getVp(1);
      let scale =
        opts.scale ??
        (opts.dpi !== undefined
          ? computePdfRasterScale(base.width, base.height, opts.isMobile ?? false, opts.dpi)
          : opts.maxPixels !== undefined
            ? computePdfThumbnailScale(base.width, base.height, opts.maxPixels)
            : computePdfPreviewScale(base.width, base.height, opts.maxWidthPx ?? 1120));
      if (opts.maxEdgePx && opts.maxEdgePx > 0) {
        const longest = Math.max(1, base.width * scale, base.height * scale);
        if (longest > opts.maxEdgePx) scale = Math.max(0.25, scale * (opts.maxEdgePx / longest));
      }
      return withRenderedPdfPage(page, { scale, rotation }, getVp(scale), bg, async (c, ctx) => {
        if (!ctx || opts.signal?.aborted) return null;
        const raw = await canvasToBlob(c, mime, mime === 'image/jpeg' ? opts.quality : undefined);
        if (!raw) return null;
        const clean =
          mime === 'image/png' ? stripPngMetadata(new Uint8Array(await raw.arrayBuffer())) : null;
        const blob = clean ? new Blob([toExactArrayBuffer(clean)], { type: mime }) : raw;
        return { blob, width: c.width, height: c.height };
      });
    },
    opts.createSession,
  );
}

/**
 * Sequentially renders JPEG thumbnails for 1-based `pageNumbers` (single-concurrency).
 */
export const renderPdfThumbnailsSequential = (
  pdfBytes: Uint8Array,
  pageNumbers: readonly number[],
  onThumbnail: (pageNumber: number, blob: Blob) => void,
  opts: RenderPdfThumbnailsOptions = {},
): Promise<void> =>
  withPdfSession(
    opts.signal,
    async (s) => {
      const pdf = await s.openDocument(pdfBytes).promise;
      await streamThumbnails(pdf, pageNumbers, opts, 0.78, onThumbnail);
    },
    opts.createSession,
  );

export async function forEachPdfPageRasterized(
  bytes: Uint8Array,
  pageNumbers: readonly number[],
  opts: ForEachPdfPageRasterizedOptions,
  onPage: (
    pageNumber: number,
    canvas: HTMLCanvasElement,
    index: number,
    total: number,
    releasePage: () => void,
  ) => Promise<void> | void,
): Promise<void> {
  throwIfAborted(opts.signal, 'rasterization');
  const bg = opts.background ?? '#ffffff';
  const session = await (opts.createSession ?? openDefaultRenderSession)(opts.signal);
  const classify = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error: unknown) {
      throw classifyPdfJsError(error, opts.signal);
    }
  };
  try {
    const doc = await classify(() => session.openDocument(bytes).promise);
    for (const [i, n] of pageNumbers.entries()) {
      throwIfAborted(opts.signal, 'rasterization');
      if (!n || n < 1 || n > doc.numPages) continue;
      const canvas = document.createElement('canvas');
      let cleanup: (() => void) | null = null;
      let released = false;
      const release = (): void => {
        if (!released) {
          released = true;
          releaseCanvas(canvas);
          cleanup?.();
        }
      };
      try {
        await classify(async () => {
          const page = await doc.getPage(n);
          cleanup = () => page.cleanup();
          const base = page.getViewport({ scale: 1 });
          const scale = computePdfRasterScale(
            base.width,
            base.height,
            opts.isMobile,
            opts.targetDpi ?? 150,
          );
          const vp = page.getViewport({ scale });
          const init = initRenderCanvas(canvas, posInt(vp.width), posInt(vp.height), bg, true);
          if (!init) {
            throw new PdfEngineError(
              'RENDER_FAILED',
              'Could not acquire 2D canvas context for PDF rasterization.',
            );
          }
          await page.render({ canvas, canvasContext: init.ctx, scale, background: init.pdfBg })
            .promise;
        });
        // Invoke caller outside classifyPdfJsError so downstream exceptions propagate verbatim.
        await onPage(n, canvas, i, pageNumbers.length, release);
      } finally {
        release();
      }
    }
  } finally {
    await session.destroy();
  }
}

export const inspectPdfPagesAndThumbnails = (
  pdfBytes: Uint8Array,
  callbacks: InspectPdfPagesAndThumbnailsCallbacks,
  opts: InspectPdfPagesAndThumbnailsOptions = {},
): Promise<readonly PdfInspectedPageMeta[]> =>
  withPdfSession(
    opts.signal,
    async (s) => {
      const pdf = await s.openDocument(pdfBytes).promise;
      const metas: PdfInspectedPageMeta[] = [];
      for (let n = 1; n <= pdf.numPages; n += 1) {
        if (isCancelled(opts)) throw new PdfEngineError('CANCELLED', 'PDF loading cancelled.');
        const p = await pdf.getPage(n);
        try {
          const vp = p.getViewport({ scale: 1, rotation: 0 });
          metas.push({
            pageNumber: n,
            widthPt: vp.width,
            heightPt: vp.height,
            rotation: normalizePdfRotation(p.rotate ?? 0),
          });
        } finally {
          p.cleanup();
        }
      }
      callbacks.onMeta(metas);
      const nums = metas.map((m) => m.pageNumber);
      await streamThumbnails(pdf, nums, opts, 0.8, callbacks.onThumbnail);
      return metas;
    },
    opts.createSession,
  );

export async function createMultiDocPdfRasterizer(
  signal?: AbortSignal,
  createSession?: CreatePdfRenderSession,
): Promise<MultiDocPdfRasterizer> {
  const session = await (createSession ?? openDefaultRenderSession)(signal);
  const docs = new Map<string, PdfRenderDocumentLike>();
  return {
    async withRasterizedPage(docKey, pdfBytes, pageNumber, opts, consumer) {
      throwIfAborted(opts.signal ?? signal, 'rasterization');
      const activeSignal = opts.signal ?? signal;
      let page: PdfRenderPageLike;
      let base: Size2D;
      let scale: number;
      let rotation: number;
      let wasClamped: boolean;
      let dims: Size2D;
      try {
        const doc = docs.get(docKey) ?? (await session.openDocument(pdfBytes).promise);
        docs.set(docKey, doc);
        page = await doc.getPage(pageNumber);
        rotation = ((page.rotate ?? 0) + (opts.extraRotation ?? 0)) % 360;
        base = page.getViewport({ scale: 1, rotation });
        scale = computePdfRasterScale(base.width, base.height, opts.isMobile, opts.dpi);
        wasClamped = scale < opts.dpi / 72 - 1e-6;
        const vp = page.getViewport({ scale, rotation });
        const round = wasClamped ? Math.floor : Math.round;
        const [rw, rh] = [round(vp.width), round(vp.height)];
        dims = opts.isMobile
          ? clampPixels(rw, rh, MAX_MOBILE_PX)
          : { width: Math.max(1, rw), height: Math.max(1, rh) };
      } catch (error: unknown) {
        throw classifyPdfJsError(error, activeSignal);
      }

      const canvas = document.createElement('canvas');
      try {
        const init = initRenderCanvas(
          canvas,
          dims.width,
          dims.height,
          opts.background ?? '#ffffff',
        );
        if (!init) {
          throw new PdfEngineError('RENDER_FAILED', 'Canvas 2D unavailable for PDF rasterization.');
        }
        try {
          await page.render({
            canvas,
            canvasContext: init.ctx,
            scale,
            rotation,
            background: init.pdfBg,
          }).promise;
        } catch (error: unknown) {
          throw classifyPdfJsError(error, activeSignal);
        }
        throwIfAborted(activeSignal, 'rasterization');
        return await consumer({
          canvas,
          ctx: init.ctx,
          width: canvas.width,
          height: canvas.height,
          baseWidthPt: base.width,
          baseHeightPt: base.height,
          wasClamped,
        });
      } finally {
        releaseCanvas(canvas);
        page.cleanup();
      }
    },
    async cleanup() {
      docs.clear();
      await session.destroy();
    },
  };
}
