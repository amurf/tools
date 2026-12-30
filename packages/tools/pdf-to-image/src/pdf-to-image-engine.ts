import {
  buildSafeZipBlob,
  isRecord,
  toExactArrayBuffer,
  type QuarterTurnDegrees,
} from '@tools/core';
import type { ImageCodecRunner } from '@tools/engine-image';
import type { EphemeralPdfSession } from '@tools/engine-pdf';
import {
  formatPageFilename,
  formatToMime,
  formatZipFilename,
  type PdfImageFormat,
  type PdfRenderDpi,
} from './pdf-to-image-utils.ts';

export type PdfInspectSession = {
  readonly openDocument: (bytes: Uint8Array) => {
    readonly promise: ReturnType<EphemeralPdfSession['openDocument']>['promise'];
  };
  readonly destroy: () => Promise<void>;
};
export type PdfToImageErrorCode =
  | 'ENCRYPTED_PDF'
  | 'INVALID_PDF'
  | 'WEBP_OFFLINE_UNAVAILABLE'
  | 'RENDER_FAILED'
  | 'CANCELLED';

export class PdfToImageError extends Error {
  readonly code: PdfToImageErrorCode;
  constructor(code: PdfToImageErrorCode, message: string) {
    super(message);
    this.name = 'PdfToImageError';
    this.code = code;
  }
}

export type PdfPageMeta = {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly rotation: QuarterTurnDegrees;
};
export type RenderedPageRaster = {
  readonly width: number;
  readonly height: number;
  readonly wasClamped: boolean;
  readonly bytes?: Uint8Array;
  readonly mime?: string;
  readonly rgba?: Uint8ClampedArray;
};
export type ExportPageRasterizeOptions = {
  readonly format: PdfImageFormat;
  readonly dpi: PdfRenderDpi;
  readonly quality: number;
  readonly transparentBackground: boolean;
  readonly isMobile: boolean;
  readonly signal?: AbortSignal;
};
export type ExportPageRasterizer = (
  pageNumber: number,
  options: ExportPageRasterizeOptions,
) => Promise<RenderedPageRaster>;
export type WebpRgbaEncoder = (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  quality: number,
) => Promise<Uint8Array>;
export type ExportProgress = {
  readonly current: number;
  readonly total: number;
  readonly pageNumber: number;
  readonly percent: number;
};
export type ExportPdfToImageOptions = {
  readonly format: PdfImageFormat;
  readonly dpi: PdfRenderDpi;
  readonly quality: number;
  readonly transparentBackground: boolean;
  readonly isMobile: boolean;
  readonly signal?: AbortSignal;
  readonly shouldCancel?: () => boolean;
  readonly onProgress?: (progress: ExportProgress) => void;
  readonly rasterizePage?: ExportPageRasterizer;
  readonly encodeWebp?: WebpRgbaEncoder;
};
export type PdfToImageExportResult = {
  readonly kind: 'single' | 'zip';
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly filename: string;
  readonly mime: string;
  readonly pageCount: number;
  readonly filenames: readonly string[];
  readonly wasClampedAny: boolean;
};

const isAbort = (err: unknown, signal?: AbortSignal): boolean =>
  Boolean(signal?.aborted) ||
  (err instanceof PdfToImageError && err.code === 'CANCELLED') ||
  (err instanceof DOMException && err.name === 'AbortError') ||
  (err instanceof Error && (err.name === 'AbortException' || err.name === 'AbortError'));

const errCode = (err: unknown): string | number | undefined =>
  isRecord(err) && (typeof err.code === 'string' || typeof err.code === 'number')
    ? err.code
    : undefined;

export function classifyPdfError(err: unknown, signal?: AbortSignal): PdfToImageError {
  if (isAbort(err, signal)) return new PdfToImageError('CANCELLED', 'PDF conversion cancelled.');
  if (err instanceof PdfToImageError) return err;
  const [name, msg, code] = [
    err instanceof Error ? err.name : '',
    err instanceof Error ? err.message : String(err),
    errCode(err),
  ];
  if (code === 'CANCELLED') return new PdfToImageError('CANCELLED', 'PDF conversion cancelled.');
  if (
    code === 'ENCRYPTED_PDF' ||
    name === 'PasswordException' ||
    code === 1 ||
    code === 2 ||
    /password|encrypted/i.test(msg)
  )
    return new PdfToImageError(
      'ENCRYPTED_PDF',
      'This PDF is password-protected or encrypted. Unlock it first before converting pages to images.',
    );
  if (code === 'INVALID_PDF' || name === 'InvalidPDFException' || /invalid pdf/i.test(msg))
    return new PdfToImageError(
      'INVALID_PDF',
      'This file does not appear to be a valid PDF document.',
    );
  return new PdfToImageError(
    'RENDER_FAILED',
    'Could not read or render this PDF locally (if offline, download tools in About while online).',
  );
}

export async function inspectPdfAndRenderThumbnails(
  pdfBytes: Uint8Array,
  callbacks: {
    readonly onMeta: (pages: readonly PdfPageMeta[]) => void;
    readonly onThumbnail: (pageNumber: number, blob: Blob) => void;
  },
  opts: {
    readonly shouldCancel?: () => boolean;
    readonly signal?: AbortSignal;
    readonly createSession?: (signal?: AbortSignal) => Promise<PdfInspectSession>;
  } = {},
): Promise<readonly PdfPageMeta[]> {
  const { inspectPdfPagesAndThumbnails } = await import('@tools/engine-pdf');
  try {
    return await inspectPdfPagesAndThumbnails(pdfBytes, callbacks, opts);
  } catch (err: unknown) {
    throw classifyPdfError(err, opts.signal);
  }
}

export async function renderSinglePagePreview(
  pdfBytes: Uint8Array,
  pageNumber: number,
  opts: {
    readonly format: PdfImageFormat;
    readonly dpi: PdfRenderDpi;
    readonly transparentBackground: boolean;
    readonly isMobile: boolean;
    readonly signal?: AbortSignal;
  },
): Promise<Blob | null> {
  const { renderPdfPageToBlob } = await import('@tools/engine-pdf');
  try {
    const res = await renderPdfPageToBlob(pdfBytes, pageNumber, {
      dpi: opts.dpi,
      maxEdgePx: 1600,
      isMobile: opts.isMobile,
      background: opts.format !== 'jpeg' && opts.transparentBackground ? 'transparent' : '#ffffff',
      mime: 'image/png',
      signal: opts.signal,
    });
    return res?.blob ?? null;
  } catch (err: unknown) {
    if (isAbort(err, opts.signal)) return null;
    throw classifyPdfError(err, opts.signal);
  }
}

async function createBrowserRasterizer(pdfBytes: Uint8Array, signal?: AbortSignal) {
  const { createMultiDocPdfRasterizer } = await import('@tools/engine-pdf');
  const multi = await createMultiDocPdfRasterizer(signal);
  const rasterize: ExportPageRasterizer = async (page, opts) => {
    try {
      return await multi.withRasterizedPage(
        'source',
        pdfBytes,
        page,
        {
          isMobile: opts.isMobile,
          dpi: opts.dpi,
          background:
            opts.format !== 'jpeg' && opts.transparentBackground ? 'transparent' : '#ffffff',
          signal: opts.signal,
        },
        async ({ canvas, ctx, width, height, wasClamped }) => {
          if (opts.format === 'webp')
            return { width, height, wasClamped, rgba: ctx.getImageData(0, 0, width, height).data };
          const { encodeCanvasToCleanImage } = await import('@tools/engine-image');
          const enc = await encodeCanvasToCleanImage(canvas, {
            format: opts.format,
            quality: opts.quality,
          });
          return { width, height, wasClamped, bytes: enc.bytes, mime: enc.mime };
        },
      );
    } catch (err: unknown) {
      throw classifyPdfError(err, opts.signal);
    }
  };
  return { rasterize, cleanup: () => multi.cleanup() };
}

async function encodePageBytes(
  raster: RenderedPageRaster,
  opts: ExportPdfToImageOptions,
  expectedMime: string,
  getWebp: () => Promise<ImageCodecRunner>,
): Promise<Uint8Array> {
  if (opts.format !== 'webp') {
    if (!raster.bytes || raster.bytes.byteLength === 0)
      throw new PdfToImageError('RENDER_FAILED', 'Missing encoded image bytes.');
    if (raster.mime && raster.mime !== expectedMime)
      throw new PdfToImageError(
        'RENDER_FAILED',
        `Unexpected image MIME type "${raster.mime}" (expected ${expectedMime}).`,
      );
    return raster.bytes;
  }
  const { hasWebpSignature } = await import('@tools/engine-image');
  if (raster.bytes && hasWebpSignature(raster.bytes)) return raster.bytes;
  if (!raster.rgba)
    throw new PdfToImageError('RENDER_FAILED', 'Missing pixel data for WebP encoding.');
  let out: Uint8Array;
  try {
    out = opts.encodeWebp
      ? await opts.encodeWebp(raster.rgba, raster.width, raster.height, opts.quality)
      : (
          await (
            await getWebp()
          ).encode({
            rgba: raster.rgba,
            width: raster.width,
            height: raster.height,
            format: 'webp',
            quality: opts.quality,
            allowNativeFallback: false,
          })
        ).bytes;
  } catch (err: unknown) {
    if (isAbort(err, opts.signal) || errCode(err) === 'CANCELLED')
      throw new PdfToImageError('CANCELLED', 'PDF conversion cancelled.');
    if (errCode(err) === 'WASM_UNAVAILABLE')
      throw new PdfToImageError(
        'WEBP_OFFLINE_UNAVAILABLE',
        'WebP encoder needs a one-time download while online. Switch to PNG or JPEG to export offline now.',
      );
    throw new PdfToImageError('RENDER_FAILED', 'Could not encode WebP image.');
  }
  if (!hasWebpSignature(out))
    throw new PdfToImageError('RENDER_FAILED', 'WebP encoder did not produce a valid WebP image.');
  return out;
}

export async function exportPdfPagesToImages(
  pdfBytes: Uint8Array,
  sourceFileName: string,
  totalPages: number,
  selectedPages: readonly number[],
  opts: ExportPdfToImageOptions,
): Promise<PdfToImageExportResult> {
  const ordered = Array.from(
    new Set(selectedPages.filter((p) => Number.isInteger(p) && p >= 1 && p <= totalPages)),
  ).toSorted((a, b) => a - b);
  if (ordered.length === 0)
    throw new PdfToImageError('RENDER_FAILED', 'Select at least one page to convert.');

  const transparentBackground = opts.format !== 'jpeg' && opts.transparentBackground;
  const expectedMime = formatToMime(opts.format);
  const browser = opts.rasterizePage ? null : await createBrowserRasterizer(pdfBytes, opts.signal);
  const rasterize = opts.rasterizePage ?? browser?.rasterize;

  const webpBox: { current: ImageCodecRunner | null } = { current: null };
  const getWebp = async (): Promise<ImageCodecRunner> => {
    webpBox.current ??= (await import('@tools/engine-image')).createImageCodecRunner();
    return webpBox.current;
  };
  const onAbort = (): void => webpBox.current?.cancel();
  opts.signal?.addEventListener('abort', onAbort, { once: true });

  const entries: { readonly name: string; readonly input: Uint8Array }[] = [];
  const filenames: string[] = [];
  let wasClampedAny = false;
  const cancelled = (): boolean =>
    (opts.shouldCancel?.() ?? false) || (opts.signal?.aborted ?? false);
  const customEnc =
    opts.rasterizePage !== undefined || (opts.format === 'webp' && opts.encodeWebp !== undefined);

  try {
    if (!rasterize) throw new PdfToImageError('RENDER_FAILED', 'PDF rasterizer unavailable.');
    for (const [i, pageNumber] of ordered.entries()) {
      if (cancelled()) throw new PdfToImageError('CANCELLED', 'PDF conversion cancelled.');
      const raster = await rasterize(pageNumber, {
        format: opts.format,
        dpi: opts.dpi,
        quality: opts.quality,
        transparentBackground,
        isMobile: opts.isMobile,
        signal: opts.signal,
      });
      if (cancelled()) throw new PdfToImageError('CANCELLED', 'PDF conversion cancelled.');
      if (raster.wasClamped) wasClampedAny = true;

      let bytes = await encodePageBytes(raster, opts, expectedMime, getWebp);
      if (customEnc) {
        const imgMod = await import('@tools/engine-image');
        bytes =
          opts.format === 'webp'
            ? imgMod.stripWebpMetadata(bytes)
            : opts.format === 'png'
              ? imgMod.stripPngMetadata(bytes)
              : imgMod.stripJpegMetadata(bytes);
      }
      const name = formatPageFilename(sourceFileName, pageNumber, totalPages, opts.format);
      filenames.push(name);
      entries.push({ name, input: bytes });
      opts.onProgress?.({
        current: i + 1,
        total: ordered.length,
        pageNumber,
        percent: Math.round(((i + 1) / ordered.length) * 100),
      });
    }

    if (entries.length === 1 && entries[0]) {
      const s = entries[0];
      return {
        kind: 'single',
        blob: new Blob([toExactArrayBuffer(s.input)], { type: expectedMime }),
        bytes: s.input,
        filename: s.name,
        mime: expectedMime,
        pageCount: 1,
        filenames,
        wasClampedAny,
      };
    }

    const zipBlob = await buildSafeZipBlob(entries);
    const zipBytes = new Uint8Array(await zipBlob.arrayBuffer());
    return {
      kind: 'zip',
      blob: new Blob([toExactArrayBuffer(zipBytes)], { type: 'application/zip' }),
      bytes: zipBytes,
      filename: formatZipFilename(sourceFileName),
      mime: 'application/zip',
      pageCount: entries.length,
      filenames,
      wasClampedAny,
    };
  } catch (err: unknown) {
    throw classifyPdfError(err, opts.signal);
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
    webpBox.current?.dispose();
    if (browser) await browser.cleanup();
  }
}
