import { describe, expect, it, vi } from 'vite-plus/test';
import {
  PdfToImageError,
  classifyPdfError,
  exportPdfPagesToImages,
  inspectPdfAndRenderThumbnails,
  type ExportPageRasterizer,
  type PdfInspectSession,
} from './pdf-to-image-engine.ts';

// Minimal valid 1x1 PNG (zero eXIf / tEXt / iTXt / zTXt chunks)
const CLEAN_1X1_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0x60, 0x60, 0x60, 0x00,
  0x00, 0x00, 0x04, 0x00, 0x01, 0x27, 0x34, 0x27, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

// Minimal valid 1x1 JPEG (SOI + APP0 JFIF + EOI, zero APP1 EXIF/XMP)
const CLEAN_1X1_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

// Minimal valid VP8L WebP header ("RIFF....WEBPVP8L", zero EXIF/XMP chunks)
const CLEAN_1X1_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x14, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c,
  0x08, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00, 0x10, 0x07, 0x10, 0x11,
]);

const png200Rasterizer: ExportPageRasterizer = async (_page, opts) => {
  expect(opts.dpi).toBe(200);
  expect(opts.transparentBackground).toBe(true);
  return {
    width: 1700,
    height: 2200,
    wasClamped: false,
    bytes: CLEAN_1X1_PNG,
    mime: 'image/png',
  };
};

const jpeg150Rasterizer: ExportPageRasterizer = async (_page, opts) => {
  // JPEG never allows transparent background
  expect(opts.transparentBackground).toBe(false);
  return {
    width: 1275,
    height: 1650,
    wasClamped: false,
    bytes: CLEAN_1X1_JPEG,
    mime: 'image/jpeg',
  };
};

const pngBatchRasterizer: ExportPageRasterizer = async () => ({
  width: 1275,
  height: 1650,
  wasClamped: false,
  bytes: CLEAN_1X1_PNG,
  mime: 'image/png',
});

const rgbaSampleRasterizer: ExportPageRasterizer = async () => ({
  width: 1,
  height: 1,
  wasClamped: false,
  rgba: new Uint8ClampedArray([255, 255, 255, 255]),
});

function hasExifOrMetadataMarkers(bytes: Uint8Array, format: 'png' | 'jpeg' | 'webp'): boolean {
  const latin1 = new TextDecoder('latin1').decode(bytes);
  if (format === 'png') {
    return (
      latin1.includes('eXIf') ||
      latin1.includes('tEXt') ||
      latin1.includes('iTXt') ||
      latin1.includes('zTXt')
    );
  }
  if (format === 'jpeg') {
    for (let i = 0; i < bytes.byteLength - 1; i += 1) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xe1) {
        return true; // APP1 (EXIF / XMP)
      }
    }
    return latin1.includes('Exif\0\0');
  }
  return latin1.includes('EXIF') || latin1.includes('XMP ');
}

describe('pdf-to-image engine', () => {
  it('classifies password-protected PDF errors cleanly and destroys the ephemeral session', async () => {
    const pwdErr = new Error('No password given');
    pwdErr.name = 'PasswordException';
    const classified = classifyPdfError(pwdErr);
    expect(classified).toBeInstanceOf(PdfToImageError);
    expect(classified.code).toBe('ENCRYPTED_PDF');

    const codedErr = Object.assign(new Error('Password required'), { code: 1 });
    expect(classifyPdfError(codedErr).code).toBe('ENCRYPTED_PDF');

    const invalidErr = new Error('Invalid PDF structure');
    invalidErr.name = 'InvalidPDFException';
    expect(classifyPdfError(invalidErr).code).toBe('INVALID_PDF');

    const destroySpy = vi.fn(async () => undefined);

    const rejectingSession: PdfInspectSession = {
      openDocument: () => ({
        promise: Promise.reject(pwdErr),
      }),
      destroy: destroySpy,
    };

    await expect(
      inspectPdfAndRenderThumbnails(
        new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        {
          onMeta: () => undefined,
          onThumbnail: () => undefined,
        },
        {
          createSession: async () => rejectingSession,
        },
      ),
    ).rejects.toMatchObject({
      name: 'PdfToImageError',
      code: 'ENCRYPTED_PDF',
    });

    expect(destroySpy).toHaveBeenCalledTimes(1);
  });

  it('exports a single selected page directly as PNG or JPEG with deterministic filenames', async () => {
    const pngRes = await exportPdfPagesToImages(new Uint8Array([1, 2, 3]), 'Payslip.pdf', 5, [3], {
      format: 'png',
      dpi: 200,
      quality: 90,
      transparentBackground: true,
      isMobile: false,
      rasterizePage: png200Rasterizer,
    });

    expect(pngRes.kind).toBe('single');
    expect(pngRes.filename).toBe('Payslip-page-03.png');
    expect(pngRes.mime).toBe('image/png');
    expect(pngRes.pageCount).toBe(1);

    const jpgRes = await exportPdfPagesToImages(new Uint8Array([1, 2, 3]), 'Ticket.pdf', 2, [1], {
      format: 'jpeg',
      dpi: 150,
      quality: 85,
      transparentBackground: true,
      isMobile: false,
      rasterizePage: jpeg150Rasterizer,
    });

    expect(jpgRes.kind).toBe('single');
    expect(jpgRes.filename).toBe('Ticket-page-01.jpg');
    expect(jpgRes.mime).toBe('image/jpeg');
  });

  it('exports multiple selected pages into a deterministic zero-padded ZIP via client-zip with progress updates', async () => {
    const progressEvents: number[] = [];

    const result = await exportPdfPagesToImages(
      new Uint8Array([1, 2, 3]),
      'Statement 2026.pdf',
      12,
      [5, 1, 3],
      {
        format: 'png',
        dpi: 150,
        quality: 90,
        transparentBackground: false,
        isMobile: false,
        rasterizePage: pngBatchRasterizer,
        onProgress: (p) => {
          progressEvents.push(p.pageNumber);
        },
      },
    );

    expect(result.kind).toBe('zip');
    expect(result.filename).toBe('Statement 2026-pages.zip');
    expect(result.mime).toBe('application/zip');
    expect(result.pageCount).toBe(3);
    expect(result.filenames).toEqual([
      'Statement 2026-page-01.png',
      'Statement 2026-page-03.png',
      'Statement 2026-page-05.png',
    ]);
    // Sorted ascending order
    expect(progressEvents).toEqual([1, 3, 5]);
    // Valid PK ZIP signature containing zero-padded entries
    expect(result.bytes[0]).toBe(0x50);
    expect(result.bytes[1]).toBe(0x4b);
    const zipLatin1 = new TextDecoder('latin1').decode(result.bytes);
    expect(zipLatin1).toContain('Statement 2026-page-01.png');
    expect(zipLatin1).toContain('Statement 2026-page-03.png');
    expect(zipLatin1).toContain('Statement 2026-page-05.png');
  });

  it('routes WebP encoding through the WebP encoder, validates RIFF/WEBP, strips EXIF, and maps offline WASM errors', async () => {
    // Append an EXIF chunk onto CLEAN_1X1_WEBP and update the RIFF size header
    const exifPayload = new TextEncoder().encode('Exif\0\0MM\0*');
    const exifChunk = new Uint8Array(8 + exifPayload.byteLength);
    exifChunk.set(new TextEncoder().encode('EXIF'), 0);
    new DataView(exifChunk.buffer).setUint32(4, exifPayload.byteLength, true);
    exifChunk.set(exifPayload, 8);
    const dirtyWebp = new Uint8Array(CLEAN_1X1_WEBP.byteLength + exifChunk.byteLength);
    dirtyWebp.set(CLEAN_1X1_WEBP, 0);
    dirtyWebp.set(exifChunk, CLEAN_1X1_WEBP.byteLength);
    new DataView(dirtyWebp.buffer).setUint32(4, dirtyWebp.byteLength - 8, true);
    expect(hasExifOrMetadataMarkers(dirtyWebp, 'webp')).toBe(true);

    const webpRes = await exportPdfPagesToImages(new Uint8Array([1]), 'doc.pdf', 1, [1], {
      format: 'webp',
      dpi: 150,
      quality: 84,
      transparentBackground: false,
      isMobile: false,
      rasterizePage: rgbaSampleRasterizer,
      encodeWebp: async () => dirtyWebp,
    });

    expect(webpRes.kind).toBe('single');
    expect(webpRes.filename).toBe('doc-page-01.webp');
    expect(webpRes.mime).toBe('image/webp');
    expect(hasExifOrMetadataMarkers(webpRes.bytes, 'webp')).toBe(false);

    // Non-RIFF/WEBP bytes from encoder must fail validation
    await expect(
      exportPdfPagesToImages(new Uint8Array([1]), 'doc.pdf', 1, [1], {
        format: 'webp',
        dpi: 150,
        quality: 84,
        transparentBackground: false,
        isMobile: false,
        rasterizePage: rgbaSampleRasterizer,
        encodeWebp: async () => CLEAN_1X1_PNG,
      }),
    ).rejects.toMatchObject({
      name: 'PdfToImageError',
      code: 'RENDER_FAILED',
    });

    // Offline WASM unavailable error maps cleanly to WEBP_OFFLINE_UNAVAILABLE
    await expect(
      exportPdfPagesToImages(new Uint8Array([1]), 'doc.pdf', 1, [1], {
        format: 'webp',
        dpi: 150,
        quality: 84,
        transparentBackground: false,
        isMobile: false,
        rasterizePage: rgbaSampleRasterizer,
        encodeWebp: async () => {
          const err = new Error('WASM offline');
          Object.assign(err, { code: 'WASM_UNAVAILABLE' });
          throw err;
        },
      }),
    ).rejects.toMatchObject({
      name: 'PdfToImageError',
      code: 'WEBP_OFFLINE_UNAVAILABLE',
    });
  });

  it('strips browser-injected PNG eXIf/tEXt chunks (WebKit ImageIO) and JPEG APP1 EXIF segments on export', async () => {
    // Inject a realistic eXIf chunk before IEND in CLEAN_1X1_PNG
    const exifPayload = new TextEncoder().encode('MM\x00*\x00\x00\x00\x08');
    const exifChunk = new Uint8Array(12 + exifPayload.byteLength);
    const dv = new DataView(exifChunk.buffer);
    dv.setUint32(0, exifPayload.byteLength, false);
    exifChunk.set(new TextEncoder().encode('eXIf'), 4);
    exifChunk.set(exifPayload, 8);
    // Insert before the 12-byte IEND chunk
    const iendOffset = CLEAN_1X1_PNG.byteLength - 12;
    const webkitPng = new Uint8Array(CLEAN_1X1_PNG.byteLength + exifChunk.byteLength);
    webkitPng.set(CLEAN_1X1_PNG.subarray(0, iendOffset), 0);
    webkitPng.set(exifChunk, iendOffset);
    webkitPng.set(CLEAN_1X1_PNG.subarray(iendOffset), iendOffset + exifChunk.byteLength);

    expect(hasExifOrMetadataMarkers(webkitPng, 'png')).toBe(true);

    const pngRes = await exportPdfPagesToImages(new Uint8Array([1]), 'safari.pdf', 1, [1], {
      format: 'png',
      dpi: 150,
      quality: 90,
      transparentBackground: false,
      isMobile: false,
      rasterizePage: async () => ({
        width: 1,
        height: 1,
        wasClamped: false,
        bytes: webkitPng,
        mime: 'image/png',
      }),
    });
    expect(hasExifOrMetadataMarkers(pngRes.bytes, 'png')).toBe(false);
    expect(pngRes.bytes).toEqual(CLEAN_1X1_PNG);

    // Inject an APP1 EXIF segment into CLEAN_1X1_JPEG after SOI (2 bytes)
    const app1Body = new TextEncoder().encode('Exif\0\0MM\0*');
    const app1Seg = new Uint8Array(4 + app1Body.byteLength);
    app1Seg[0] = 0xff;
    app1Seg[1] = 0xe1;
    app1Seg[2] = 0x00;
    app1Seg[3] = 2 + app1Body.byteLength;
    app1Seg.set(app1Body, 4);

    const exifJpeg = new Uint8Array(CLEAN_1X1_JPEG.byteLength + app1Seg.byteLength);
    exifJpeg.set(CLEAN_1X1_JPEG.subarray(0, 2), 0);
    exifJpeg.set(app1Seg, 2);
    exifJpeg.set(CLEAN_1X1_JPEG.subarray(2), 2 + app1Seg.byteLength);

    expect(hasExifOrMetadataMarkers(exifJpeg, 'jpeg')).toBe(true);

    const jpgRes = await exportPdfPagesToImages(new Uint8Array([1]), 'safari.pdf', 1, [1], {
      format: 'jpeg',
      dpi: 150,
      quality: 85,
      transparentBackground: false,
      isMobile: false,
      rasterizePage: async () => ({
        width: 1,
        height: 1,
        wasClamped: false,
        bytes: exifJpeg,
        mime: 'image/jpeg',
      }),
    });
    expect(hasExifOrMetadataMarkers(jpgRes.bytes, 'jpeg')).toBe(false);
    expect(jpgRes.bytes).toEqual(CLEAN_1X1_JPEG);
  });

  it('aborts cleanly mid-batch when cancelled', async () => {
    const ctrl = new AbortController();
    let rendered = 0;
    const rasterizer: ExportPageRasterizer = async () => {
      rendered += 1;
      ctrl.abort();
      return {
        width: 100,
        height: 100,
        wasClamped: false,
        bytes: CLEAN_1X1_PNG,
        mime: 'image/png',
      };
    };

    await expect(
      exportPdfPagesToImages(new Uint8Array([1]), 'doc.pdf', 3, [1, 2, 3], {
        format: 'png',
        dpi: 150,
        quality: 90,
        transparentBackground: false,
        isMobile: false,
        signal: ctrl.signal,
        rasterizePage: rasterizer,
      }),
    ).rejects.toMatchObject({
      name: 'PdfToImageError',
      code: 'CANCELLED',
    });

    expect(rendered).toBe(1);
  });
});
