import { toExactArrayBuffer, type QuarterTurnDegrees } from '@suite/core';
import type { ImageCodecRunner } from '@suite/engine-image';
import type { EphemeralPdfSession } from '@suite/engine-pdf';

export interface PdfInspectSession {
  readonly openDocument: (bytes: Uint8Array) => {
    readonly promise: ReturnType<EphemeralPdfSession['openDocument']>['promise'];
  };
  readonly destroy: () => Promise<void>;
}
import {
  computePageRenderDimensions,
  formatPageFilename,
  formatToMime,
  formatZipFilename,
  type PdfImageFormat,
  type PdfRenderDpi,
} from './pdf-to-image-utils.ts';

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

export interface PdfPageMeta {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly rotation: QuarterTurnDegrees;
}

export interface RenderedPageRaster {
  readonly width: number;
  readonly height: number;
  readonly wasClamped: boolean;
  readonly bytes?: Uint8Array;
  readonly mime?: string;
  readonly rgba?: Uint8ClampedArray;
}

export interface ExportPageRasterizeOptions {
  readonly format: PdfImageFormat;
  readonly dpi: PdfRenderDpi;
  readonly quality: number;
  readonly transparentBackground: boolean;
  readonly isMobile: boolean;
  readonly signal?: AbortSignal;
}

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

export interface ExportProgress {
  readonly current: number;
  readonly total: number;
  readonly pageNumber: number;
  readonly percent: number;
}

export interface ExportPdfToImageOptions {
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
}

export interface PdfToImageExportResult {
  readonly kind: 'single' | 'zip';
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly filename: string;
  readonly mime: string;
  readonly pageCount: number;
  readonly filenames: readonly string[];
  readonly wasClampedAny: boolean;
}

function normalizeQuarterTurn(angle: number): QuarterTurnDegrees {
  const normalized = ((Math.round(angle) % 360) + 360) % 360;
  if (normalized === 90 || normalized === 180 || normalized === 270) {
    return normalized;
  }
  return 0;
}

function isAbortLike(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof PdfToImageError && error.code === 'CANCELLED') return true;
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  if (error instanceof Error && (error.name === 'AbortException' || error.name === 'AbortError')) {
    return true;
  }
  return false;
}

function readErrorCode(error: unknown): string | number | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code;
    if (typeof code === 'string' || typeof code === 'number') {
      return code;
    }
  }
  return undefined;
}

/**
 * Classifies unknown errors from `pdfjs-dist` into calm, actionable `PdfToImageError` values.
 */
export function classifyPdfError(error: unknown, signal?: AbortSignal): PdfToImageError {
  if (isAbortLike(error, signal)) {
    return new PdfToImageError('CANCELLED', 'PDF conversion cancelled.');
  }
  if (error instanceof PdfToImageError) {
    return error;
  }
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  const code = readErrorCode(error);

  if (
    name === 'PasswordException' ||
    code === 1 ||
    code === 2 ||
    /password|encrypted/i.test(message)
  ) {
    return new PdfToImageError(
      'ENCRYPTED_PDF',
      'This PDF is password-protected or encrypted. Unlock it first before converting pages to images.',
    );
  }

  if (name === 'InvalidPDFException' || /invalid pdf/i.test(message)) {
    return new PdfToImageError(
      'INVALID_PDF',
      'This file does not appear to be a valid PDF document.',
    );
  }

  return new PdfToImageError(
    'RENDER_FAILED',
    'Could not read or render this PDF locally (if offline, download tools in About while online).',
  );
}

function checkWebpMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

const PNG_METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

function stripPngMetadataChunks(bytes: Uint8Array): Uint8Array {
  if (
    bytes.byteLength < 8 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return bytes;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let totalLen = 8;
  let offset = 8;
  let strippedAny = false;

  while (offset + 12 <= bytes.byteLength) {
    const dataLen = view.getUint32(offset, false);
    const chunkEnd = offset + 12 + dataLen;
    if (chunkEnd > bytes.byteLength) {
      return bytes;
    }
    const type = String.fromCharCode(
      bytes[offset + 4] ?? 0,
      bytes[offset + 5] ?? 0,
      bytes[offset + 6] ?? 0,
      bytes[offset + 7] ?? 0,
    );
    if (PNG_METADATA_CHUNKS.has(type)) {
      strippedAny = true;
    } else {
      const slice = bytes.subarray(offset, chunkEnd);
      kept.push(slice);
      totalLen += slice.byteLength;
    }
    offset = chunkEnd;
  }

  if (!strippedAny) return bytes;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of kept) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return out;
}

function stripJpegMetadataSegments(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return bytes;
  }
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let totalLen = 2;
  let offset = 2;
  let strippedAny = false;

  while (offset + 1 < bytes.byteLength && bytes[offset] === 0xff) {
    let markerPos = offset + 1;
    while (markerPos < bytes.byteLength && bytes[markerPos] === 0xff) {
      markerPos += 1;
    }
    if (markerPos >= bytes.byteLength) break;
    const marker = bytes[markerPos] ?? 0;

    // SOS (0xDA) or EOI (0xD9): keep remainder verbatim
    if (marker === 0xda || marker === 0xd9) {
      const rest = bytes.subarray(offset);
      kept.push(rest);
      totalLen += rest.byteLength;
      offset = bytes.byteLength;
      break;
    }

    // Standalone markers without length
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      const segEnd = markerPos + 1;
      const slice = bytes.subarray(offset, segEnd);
      kept.push(slice);
      totalLen += slice.byteLength;
      offset = segEnd;
      continue;
    }

    if (markerPos + 2 >= bytes.byteLength) return bytes;
    const segLen = ((bytes[markerPos + 1] ?? 0) << 8) | (bytes[markerPos + 2] ?? 0);
    const segEnd = markerPos + 1 + segLen;
    if (segLen < 2 || segEnd > bytes.byteLength) return bytes;

    // Drop APP1 (EXIF/XMP), APP13 (IPTC), and COM (comment)
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
      strippedAny = true;
    } else {
      const slice = bytes.subarray(offset, segEnd);
      kept.push(slice);
      totalLen += slice.byteLength;
    }
    offset = segEnd;
  }

  if (!strippedAny) return bytes;
  if (offset < bytes.byteLength) {
    const tail = bytes.subarray(offset);
    kept.push(tail);
    totalLen += tail.byteLength;
  }

  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of kept) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return out;
}

function stripExportedImageMetadata(bytes: Uint8Array, format: PdfImageFormat): Uint8Array {
  if (format === 'png') return stripPngMetadataChunks(bytes);
  if (format === 'jpeg') return stripJpegMetadataSegments(bytes);
  return bytes;
}

async function encodeCanvasToBlob(
  canvas: HTMLCanvasElement,
  mime: 'image/png' | 'image/jpeg',
  quality?: number,
): Promise<Blob> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new PdfToImageError('RENDER_FAILED', `Could not encode ${mime} output.`));
      },
      mime,
      mime === 'image/jpeg' ? quality : undefined,
    );
  });
  if (blob.type !== mime) {
    throw new PdfToImageError('RENDER_FAILED', `Browser emitted ${blob.type} instead of ${mime}.`);
  }
  return blob;
}

/**
 * Inspects a PDF's page count + visual dimensions and sequentially renders <= 0.5 MP thumbnails
 * (concurrency = 1) using an ephemeral `pdfjs-dist` worker that terminates in `finally`.
 */
export async function inspectPdfAndRenderThumbnails(
  pdfBytes: Uint8Array,
  callbacks: {
    readonly onMeta: (pages: readonly PdfPageMeta[]) => void;
    readonly onThumbnail: (pageNumber: number, blob: Blob) => void;
  },
  options: {
    readonly shouldCancel?: () => boolean;
    readonly signal?: AbortSignal;
    readonly createSession?: (signal?: AbortSignal) => Promise<PdfInspectSession>;
  } = {},
): Promise<readonly PdfPageMeta[]> {
  const enginePdf = await import('@suite/engine-pdf');
  const session = await (options.createSession ?? enginePdf.createEphemeralPdfSession)(
    options.signal,
  );

  try {
    const pdf = await session.openDocument(pdfBytes).promise;
    const metas: PdfPageMeta[] = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      if (options.shouldCancel?.() || options.signal?.aborted) {
        throw new PdfToImageError('CANCELLED', 'Loading cancelled.');
      }
      const page = await pdf.getPage(pageNumber);
      try {
        const rotation = normalizeQuarterTurn(page.rotate);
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
      const baseVp = page.getViewport({ scale: 1 });
      const scale = enginePdf.computePdfThumbnailScale(baseVp.width, baseVp.height);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      try {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvas, canvasContext: ctx, viewport, background: '#ffffff' })
            .promise;
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.8),
          );
          if (blob && !options.shouldCancel?.() && !options.signal?.aborted) {
            callbacks.onThumbnail(meta.pageNumber, blob);
          }
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }

    return metas;
  } catch (error: unknown) {
    throw classifyPdfError(error, options.signal);
  } finally {
    await session.destroy();
  }
}

/**
 * Renders a single PDF page preview image Blob (with optional transparency for PNG/WebP)
 * and terminates its ephemeral `pdfjs-dist` worker immediately in `finally`.
 */
export async function renderSinglePagePreview(
  pdfBytes: Uint8Array,
  pageNumber: number,
  options: {
    readonly format: PdfImageFormat;
    readonly dpi: PdfRenderDpi;
    readonly transparentBackground: boolean;
    readonly isMobile: boolean;
    readonly signal?: AbortSignal;
  },
): Promise<Blob | null> {
  const { createEphemeralPdfSession } = await import('@suite/engine-pdf');
  const session = await createEphemeralPdfSession(options.signal);
  try {
    const pdf = await session.openDocument(pdfBytes).promise;
    if (options.signal?.aborted) return null;

    const page = await pdf.getPage(pageNumber);
    const rotation = normalizeQuarterTurn(page.rotate);
    const unrotatedVp = page.getViewport({ scale: 1, rotation: 0 });
    const targetDims = computePageRenderDimensions(
      unrotatedVp.width,
      unrotatedVp.height,
      rotation,
      options.dpi,
      options.isMobile,
    );

    // Cap interactive preview canvas at 1600px max edge for crisp zoom without wasting RAM
    const previewCap = Math.min(1, 1600 / Math.max(1, targetDims.width, targetDims.height));
    const scale = Math.max(0.25, targetDims.scale * previewCap);
    const viewport = page.getViewport({ scale });
    const useTransparent = options.format !== 'jpeg' && options.transparentBackground;

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      if (useTransparent) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
        background: useTransparent ? 'rgba(0,0,0,0)' : '#ffffff',
      }).promise;
      if (options.signal?.aborted) return null;
      return await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png'),
      );
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }
  } catch (error: unknown) {
    if (isAbortLike(error, options.signal)) return null;
    throw classifyPdfError(error, options.signal);
  } finally {
    await session.destroy();
  }
}

async function createBrowserExportRasterizer(
  pdfBytes: Uint8Array,
  signal?: AbortSignal,
): Promise<{
  readonly rasterize: ExportPageRasterizer;
  readonly cleanup: () => Promise<void>;
}> {
  const { createEphemeralPdfSession } = await import('@suite/engine-pdf');
  const session = await createEphemeralPdfSession(signal);
  const pdf = await session.openDocument(pdfBytes).promise;

  const rasterize: ExportPageRasterizer = async (pageNumber, opts) => {
    if (opts.signal?.aborted) {
      throw new PdfToImageError('CANCELLED', 'PDF conversion cancelled.');
    }

    const page = await pdf.getPage(pageNumber);
    const rotation = normalizeQuarterTurn(page.rotate);
    const unrotatedVp = page.getViewport({ scale: 1, rotation: 0 });
    const dims = computePageRenderDimensions(
      unrotatedVp.width,
      unrotatedVp.height,
      rotation,
      opts.dpi,
      opts.isMobile,
    );
    const viewport = page.getViewport({ scale: dims.scale });
    const useTransparent = opts.format !== 'jpeg' && opts.transparentBackground;

    const canvas = document.createElement('canvas');
    canvas.width = dims.width;
    canvas.height = dims.height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new PdfToImageError('RENDER_FAILED', 'Canvas 2D context is unavailable.');
      }

      if (useTransparent) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
        background: useTransparent ? 'rgba(0,0,0,0)' : '#ffffff',
      }).promise;

      if (opts.signal?.aborted) {
        throw new PdfToImageError('CANCELLED', 'PDF conversion cancelled.');
      }

      if (opts.format === 'webp') {
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return {
          width: canvas.width,
          height: canvas.height,
          wasClamped: dims.wasClamped,
          rgba: imageData.data,
        };
      }

      const mime = opts.format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const blob = await encodeCanvasToBlob(canvas, mime, opts.quality / 100);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return {
        width: canvas.width,
        height: canvas.height,
        wasClamped: dims.wasClamped,
        bytes,
        mime,
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }
  };

  return {
    rasterize,
    cleanup: () => session.destroy(),
  };
}

/**
 * Sequentially renders selected PDF pages (concurrency = 1) to PNG, JPEG, or Safari-safe WebP
 * with zero EXIF/PDF metadata, returning a direct single-page file or a deterministic
 * zero-padded `.zip` archive via lazy `client-zip`.
 */
export async function exportPdfPagesToImages(
  pdfBytes: Uint8Array,
  sourceFileName: string,
  totalPages: number,
  selectedPages: readonly number[],
  options: ExportPdfToImageOptions,
): Promise<PdfToImageExportResult> {
  const orderedPages = Array.from(
    new Set(selectedPages.filter((p) => Number.isInteger(p) && p >= 1 && p <= totalPages)),
  ).toSorted((a, b) => a - b);

  if (orderedPages.length === 0) {
    throw new PdfToImageError('RENDER_FAILED', 'Select at least one page to convert.');
  }

  const effectiveTransparent = options.format !== 'jpeg' && options.transparentBackground;
  const expectedMime = formatToMime(options.format);

  const browserRasterizer = options.rasterizePage
    ? null
    : await createBrowserExportRasterizer(pdfBytes, options.signal);
  const rasterizeFn = options.rasterizePage ?? browserRasterizer?.rasterize;

  let webpRunner: ImageCodecRunner | null = null;
  const onAbortWebp = (): void => {
    webpRunner?.cancel();
  };
  options.signal?.addEventListener('abort', onAbortWebp, { once: true });

  const entries: { readonly name: string; readonly input: Uint8Array }[] = [];
  const filenames: string[] = [];
  let wasClampedAny = false;

  try {
    if (!rasterizeFn) {
      throw new PdfToImageError('RENDER_FAILED', 'PDF rasterizer unavailable.');
    }

    for (let i = 0; i < orderedPages.length; i += 1) {
      if (options.shouldCancel?.() || options.signal?.aborted) {
        throw new PdfToImageError('CANCELLED', 'PDF conversion cancelled.');
      }

      const pageNumber = orderedPages[i];
      if (pageNumber === undefined) continue;

      const raster = await rasterizeFn(pageNumber, {
        format: options.format,
        dpi: options.dpi,
        quality: options.quality,
        transparentBackground: effectiveTransparent,
        isMobile: options.isMobile,
        signal: options.signal,
      });

      if (options.shouldCancel?.() || options.signal?.aborted) {
        throw new PdfToImageError('CANCELLED', 'PDF conversion cancelled.');
      }

      if (raster.wasClamped) {
        wasClampedAny = true;
      }

      let outputBytes: Uint8Array;
      if (options.format === 'webp') {
        if (raster.bytes && checkWebpMagic(raster.bytes)) {
          outputBytes = raster.bytes;
        } else if (raster.rgba) {
          try {
            if (options.encodeWebp) {
              outputBytes = await options.encodeWebp(
                raster.rgba,
                raster.width,
                raster.height,
                options.quality,
              );
            } else {
              if (!webpRunner) {
                const { createImageCodecRunner } = await import('@suite/engine-image');
                webpRunner = createImageCodecRunner();
              }
              const encoded = await webpRunner.encode({
                rgba: raster.rgba,
                width: raster.width,
                height: raster.height,
                format: 'webp',
                quality: options.quality,
                allowNativeFallback: false,
              });
              outputBytes = encoded.bytes;
            }
          } catch (error: unknown) {
            if (isAbortLike(error, options.signal) || readErrorCode(error) === 'CANCELLED') {
              throw new PdfToImageError('CANCELLED', 'PDF conversion cancelled.');
            }
            if (readErrorCode(error) === 'WASM_UNAVAILABLE') {
              throw new PdfToImageError(
                'WEBP_OFFLINE_UNAVAILABLE',
                'WebP encoder needs a one-time download while online. Switch to PNG or JPEG to export offline now.',
              );
            }
            throw new PdfToImageError('RENDER_FAILED', 'Could not encode WebP image.');
          }

          if (!checkWebpMagic(outputBytes)) {
            throw new PdfToImageError(
              'RENDER_FAILED',
              'WebP encoder did not produce a valid WebP image.',
            );
          }
        } else {
          throw new PdfToImageError('RENDER_FAILED', 'Missing pixel data for WebP encoding.');
        }
      } else {
        if (!raster.bytes || raster.bytes.byteLength === 0) {
          throw new PdfToImageError('RENDER_FAILED', 'Missing encoded image bytes.');
        }
        if (raster.mime && raster.mime !== expectedMime) {
          throw new PdfToImageError(
            'RENDER_FAILED',
            `Unexpected image MIME type "${raster.mime}" (expected ${expectedMime}).`,
          );
        }
        outputBytes = raster.bytes;
      }

      const cleanBytes = stripExportedImageMetadata(outputBytes, options.format);
      const filename = formatPageFilename(sourceFileName, pageNumber, totalPages, options.format);
      filenames.push(filename);
      entries.push({ name: filename, input: cleanBytes });

      options.onProgress?.({
        current: i + 1,
        total: orderedPages.length,
        pageNumber,
        percent: Math.round(((i + 1) / orderedPages.length) * 100),
      });
    }

    if (entries.length === 1) {
      const single = entries[0];
      if (!single) {
        throw new PdfToImageError('RENDER_FAILED', 'No image was generated.');
      }
      const blob = new Blob([toExactArrayBuffer(single.input)], { type: expectedMime });
      return {
        kind: 'single',
        blob,
        bytes: single.input,
        filename: single.name,
        mime: expectedMime,
        pageCount: 1,
        filenames,
        wasClampedAny,
      };
    }

    const { downloadZip } = await import('client-zip');
    const zipBlob = await downloadZip(entries).blob();
    const zipBytes = new Uint8Array(await zipBlob.arrayBuffer());
    const zipFilename = formatZipFilename(sourceFileName);

    return {
      kind: 'zip',
      blob: new Blob([toExactArrayBuffer(zipBytes)], { type: 'application/zip' }),
      bytes: zipBytes,
      filename: zipFilename,
      mime: 'application/zip',
      pageCount: entries.length,
      filenames,
      wasClampedAny,
    };
  } catch (error: unknown) {
    throw classifyPdfError(error, options.signal);
  } finally {
    options.signal?.removeEventListener('abort', onAbortWebp);
    webpRunner?.dispose();
    if (browserRasterizer) {
      await browserRasterizer.cleanup();
    }
  }
}
