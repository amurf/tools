import type { WorkerErrorEventLike, WorkerLike, WorkerMessageEventLike } from '@suite/core';
import { describe, expect, it, vi } from 'vite-plus/test';
import { DEFAULT_SCAN_QUAD } from './homography.ts';
import {
  createScanWorkerRunner,
  exportScannedImages,
  exportScannedPdf,
  rotateRgbaClockwise90,
  ScanEngineError,
  type ExportableScanPage,
} from './scan-engine.ts';

/**
 * Valid 1x1 white PNG bytes (67 bytes, zero metadata).
 */
const TINY_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xff, 0xff, 0x3f,
  0x00, 0x05, 0xfe, 0x02, 0xfe, 0xa7, 0x35, 0x81, 0x84, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

function createMockWorker(mode: 'succeed' | 'hang' | 'error'): {
  readonly worker: WorkerLike;
  readonly terminateSpy: ReturnType<typeof vi.fn>;
} {
  const listeners = new Map<string, Set<(...args: never[]) => void>>([
    ['message', new Set()],
    ['error', new Set()],
  ]);
  const terminateSpy = vi.fn();

  const worker: WorkerLike = {
    postMessage() {
      if (mode === 'succeed') {
        queueMicrotask(() => {
          const handlers = listeners.get('message');
          if (!handlers) return;
          for (const listener of handlers) {
            Reflect.apply(listener, worker, [{ data: { type: 'progress', progress: 50 } }]);
            Reflect.apply(listener, worker, [
              {
                data: {
                  type: 'result',
                  data: {
                    rgba: new Uint8ClampedArray(4 * 4 * 4).fill(255),
                    width: 4,
                    height: 4,
                    wasClamped: false,
                  },
                },
              },
            ]);
          }
        });
      } else if (mode === 'error') {
        queueMicrotask(() => {
          const handlers = listeners.get('error');
          if (!handlers) return;
          for (const listener of handlers) {
            Reflect.apply(listener, worker, [{ message: 'Simulated worker crash' }]);
          }
        });
      }
    },
    terminate: terminateSpy,
    addEventListener(
      type: 'message' | 'error',
      listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
    ) {
      listeners.get(type)?.add(listener);
    },
    removeEventListener(
      type: 'message' | 'error',
      listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
    ) {
      listeners.get(type)?.delete(listener);
    },
  };

  return { worker, terminateSpy };
}

describe('scan-engine PDF/image export and ephemeral worker lifecycle', () => {
  it('exports a multi-page PDF with expected page count, A4 dimensions, and stripped Info/XMP metadata', async () => {
    const pages: readonly ExportableScanPage[] = [
      { bytes: TINY_PNG_BYTES, mime: 'image/png', width: 1200, height: 1700 },
      { bytes: TINY_PNG_BYTES, mime: 'image/png', width: 1700, height: 1200 },
    ];

    const result = await exportScannedPdf(pages, { pageSize: 'a4' });
    expect(result.mime).toBe('application/pdf');
    expect(result.filename).toBe('scanned-document.pdf');
    expect(result.pageCount).toBe(2);
    expect(new TextDecoder().decode(result.bytes.subarray(0, 5))).toBe('%PDF-');

    const { loadPdfLib } = await import('@suite/engine-pdf');
    const { PDFDocument, PDFName } = await loadPdfLib();
    const loaded = await PDFDocument.load(result.bytes, { updateMetadata: false });
    expect(loaded.getPageCount()).toBe(2);

    // Portrait page 1 -> A4 portrait (595.28 x 841.89 pt), landscape page 2 -> A4 landscape
    const p1 = loaded.getPage(0).getSize();
    const p2 = loaded.getPage(1).getSize();
    expect(p1.width).toBeCloseTo(595.28, 1);
    expect(p1.height).toBeCloseTo(841.89, 1);
    expect(p2.width).toBeCloseTo(841.89, 1);
    expect(p2.height).toBeCloseTo(595.28, 1);

    // Verify Info dictionary and XMP Metadata stream are completely absent
    expect(loaded.catalog.get(PDFName.of('Metadata'))).toBeUndefined();
    expect(loaded.context.trailerInfo.Info).toBeUndefined();
    expect(loaded.getTitle()).toBeUndefined();
    expect(loaded.getAuthor()).toBeUndefined();
    expect(loaded.getProducer()).toBeUndefined();
    expect(loaded.getCreator()).toBeUndefined();
  });

  it('exports Fit-to-Page and US Letter PDF page sizes accurately', async () => {
    const pages: readonly ExportableScanPage[] = [
      { bytes: TINY_PNG_BYTES, mime: 'image/png', width: 800, height: 1600 },
    ];

    const { loadPdfLib } = await import('@suite/engine-pdf');
    const { PDFDocument } = await loadPdfLib();

    const letter = await exportScannedPdf(pages, { pageSize: 'letter' });
    const letterDoc = await PDFDocument.load(letter.bytes, { updateMetadata: false });
    expect(letterDoc.getPage(0).getSize().width).toBeCloseTo(612, 1);
    expect(letterDoc.getPage(0).getSize().height).toBeCloseTo(792, 1);

    const fit = await exportScannedPdf(pages, { pageSize: 'fit' });
    const fitDoc = await PDFDocument.load(fit.bytes, { updateMetadata: false });
    const fitSize = fitDoc.getPage(0).getSize();
    expect(fitSize.height / fitSize.width).toBeCloseTo(2, 2);
  });

  it('exports single image directly and multiple images as a ZIP archive', async () => {
    const single = await exportScannedImages(
      [{ bytes: TINY_PNG_BYTES, mime: 'image/png', width: 100, height: 100 }],
      { format: 'png' },
    );
    expect(single.filename).toBe('scan-page-01.png');
    expect(single.mime).toBe('image/png');
    expect(single.bytes).toEqual(TINY_PNG_BYTES);

    const multi = await exportScannedImages(
      [
        { bytes: TINY_PNG_BYTES, mime: 'image/png', width: 100, height: 100 },
        { bytes: TINY_PNG_BYTES, mime: 'image/png', width: 100, height: 100 },
      ],
      { format: 'png' },
    );
    expect(multi.filename).toBe('scanned-pages.zip');
    expect(multi.mime).toBe('application/zip');
    // ZIP local file header signature PK\x03\x04
    expect(multi.bytes[0]).toBe(0x50);
    expect(multi.bytes[1]).toBe(0x4b);
    expect(multi.bytes[2]).toBe(0x03);
    expect(multi.bytes[3]).toBe(0x04);
  });

  it('terminates ephemeral scan worker immediately on finish, cancel, and error', async () => {
    const progressValues: number[] = [];
    const okMock = createMockWorker('succeed');
    const runner = createScanWorkerRunner({ createWorker: () => okMock.worker });

    const out = await runner.process(
      {
        srcRgba: new Uint8ClampedArray(4 * 4 * 4).fill(180),
        srcWidth: 4,
        srcHeight: 4,
        quadNorm: DEFAULT_SCAN_QUAD,
        preset: 'auto',
        filterMode: 'bw',
        contrast: 50,
        isMobile: false,
      },
      { onProgress: (p) => progressValues.push(p) },
    );

    expect(out.width).toBe(4);
    expect(out.height).toBe(4);
    expect(progressValues).toContain(50);
    expect(okMock.terminateSpy).toHaveBeenCalledTimes(1);

    // Cancel terminates hanging worker immediately and throws ScanEngineError('CANCELLED')
    const hangMock = createMockWorker('hang');
    const cancelRunner = createScanWorkerRunner({ createWorker: () => hangMock.worker });
    const pending = cancelRunner.process({
      srcRgba: new Uint8ClampedArray(4 * 4 * 4),
      srcWidth: 4,
      srcHeight: 4,
      quadNorm: DEFAULT_SCAN_QUAD,
      preset: 'auto',
      filterMode: 'bw',
      contrast: 50,
      isMobile: false,
    });
    cancelRunner.cancel();
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(hangMock.terminateSpy).toHaveBeenCalledTimes(1);

    // Worker error terminates worker immediately
    const errMock = createMockWorker('error');
    const errRunner = createScanWorkerRunner({ createWorker: () => errMock.worker });
    await expect(
      errRunner.process({
        srcRgba: new Uint8ClampedArray(4 * 4 * 4),
        srcWidth: 4,
        srcHeight: 4,
        quadNorm: DEFAULT_SCAN_QUAD,
        preset: 'auto',
        filterMode: 'bw',
        contrast: 50,
        isMobile: false,
      }),
    ).rejects.toBeInstanceOf(ScanEngineError);
    expect(errMock.terminateSpy).toHaveBeenCalledTimes(1);
  });

  it('rotates RGBA buffers 90 degrees clockwise and returns identically after 4 rotations', () => {
    // 2x3 image with distinct pixel values
    const w = 2;
    const h = 3;
    const original = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      original[i * 4] = i * 20;
      original[i * 4 + 1] = i * 10;
      original[i * 4 + 2] = 255 - i * 15;
      original[i * 4 + 3] = 255;
    }

    let cur: { readonly rgba: Uint8ClampedArray; readonly width: number; readonly height: number } =
      {
        rgba: original,
        width: w,
        height: h,
      };
    cur = rotateRgbaClockwise90(cur.rgba, cur.width, cur.height);
    expect(cur.width).toBe(3);
    expect(cur.height).toBe(2);
    // Original TL (0,0) -> new TR (2,0)
    expect(cur.rgba[2 * 4]).toBe(original[0]);

    for (let i = 0; i < 3; i += 1) {
      cur = rotateRgbaClockwise90(cur.rgba, cur.width, cur.height);
    }
    expect(cur.width).toBe(w);
    expect(cur.height).toBe(h);
    expect(Array.from(cur.rgba)).toEqual(Array.from(original));
  });

  it('strips WebKit CoreGraphics APP1 EXIF and APP13 Photoshop segments via @suite/engine-image', async () => {
    const { stripJpegMetadata } = await import('@suite/engine-image');
    const soi = [0xff, 0xd8];
    const app0 = [0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46]; // JFIF kept
    const app1 = [0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // Exif stripped
    const app13 = [0xff, 0xed, 0x00, 0x06, 0x38, 0x42, 0x49, 0x4d]; // 8BIM stripped
    const sosAndEoi = [0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0xff, 0xd9];

    const dirty = new Uint8Array([...soi, ...app0, ...app1, ...app13, ...sosAndEoi]);
    const clean = stripJpegMetadata(dirty);
    expect(Array.from(clean)).toEqual([...soi, ...app0, ...sosAndEoi]);
  });
});
