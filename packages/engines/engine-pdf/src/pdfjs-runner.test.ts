// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vite-plus/test';
import {
  PDF_MAX_THUMBNAIL_PIXELS,
  PDF_MOBILE_MAX_RASTER_PIXELS,
  PdfEncryptedError,
  PdfEngineError,
  classifyPdfJsError,
  computePdfPreviewScale,
  computePdfRasterScale,
  computePdfThumbnailScale,
  forEachPdfPageRasterized,
  loadPdfLib,
  loadUnencryptedPdfDocument,
  type PdfRasterSessionLike,
} from './index.ts';

describe('pdfjs-runner & pdflib-helpers deepened seam', () => {
  it('computes bounded thumbnail, preview, and mobile raster scales', () => {
    const thumbScale = computePdfThumbnailScale(612, 792);
    expect(612 * thumbScale * (792 * thumbScale)).toBeLessThanOrEqual(PDF_MAX_THUMBNAIL_PIXELS + 5);

    const previewScale = computePdfPreviewScale(5000, 5000, 1120);
    expect(5000 * previewScale * (5000 * previewScale)).toBeLessThanOrEqual(
      PDF_MOBILE_MAX_RASTER_PIXELS + 10,
    );

    const desktopRaster = computePdfRasterScale(2400, 3200, false, 150);
    expect(desktopRaster).toBeCloseTo(150 / 72, 4);

    const mobileRaster = computePdfRasterScale(2400, 3200, true, 200);
    expect(2400 * mobileRaster * (3200 * mobileRaster)).toBeLessThanOrEqual(
      PDF_MOBILE_MAX_RASTER_PIXELS + 50,
    );
  });

  it('classifies password, invalid PDF, abort, and render errors into typed PdfEngineError codes', () => {
    const passwordErr = new Error('No password given');
    passwordErr.name = 'PasswordException';
    expect(classifyPdfJsError(passwordErr)).toMatchObject({
      name: 'PdfEngineError',
      code: 'ENCRYPTED_PDF',
    });

    const invalidErr = new Error('Invalid PDF structure');
    invalidErr.name = 'InvalidPDFException';
    expect(classifyPdfJsError(invalidErr)).toMatchObject({
      code: 'INVALID_PDF',
    });

    const abortCtrl = new AbortController();
    abortCtrl.abort();
    expect(classifyPdfJsError(new Error('anything'), abortCtrl.signal)).toMatchObject({
      code: 'CANCELLED',
    });

    expect(classifyPdfJsError(new Error('Canvas OOM'))).toMatchObject({
      code: 'RENDER_FAILED',
    });
  });

  it('loadUnencryptedPdfDocument loads valid PDFs and rejects encrypted PDFs with PdfEncryptedError', async () => {
    const { PDFDocument, PDFString } = await loadPdfLib();
    const validDoc = await PDFDocument.create();
    validDoc.addPage([300, 400]);
    const validBytes = await validDoc.save();

    const loaded = await loadUnencryptedPdfDocument(validBytes);
    expect(loaded.getPageCount()).toBe(1);

    const encDoc = await PDFDocument.create();
    encDoc.addPage([300, 400]);
    const encryptDict = encDoc.context.obj({
      Filter: 'Standard',
      V: 1,
      R: 2,
      O: PDFString.of('0123456789abcdef0123456789abcdef'),
      U: PDFString.of('0123456789abcdef0123456789abcdef'),
      P: -4,
    });
    encDoc.context.trailerInfo.Encrypt = encDoc.context.register(encryptDict);
    const encBytes = await encDoc.save();

    await expect(loadUnencryptedPdfDocument(encBytes)).rejects.toBeInstanceOf(PdfEncryptedError);
  });

  it('forEachPdfPageRasterized fills #ffffff by default, cleans up canvas/page/session, and isolates onPage errors', async () => {
    const destroyMock = vi.fn(async () => {});
    const cleanupMock = vi.fn();
    const fillRectMock = vi.fn();
    const renderSpy = vi.fn(() => ({ promise: Promise.resolve() }));
    const observedCanvases: HTMLCanvasElement[] = [];

    const origGetContext = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'getContext',
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value() {
        if (this instanceof HTMLCanvasElement) observedCanvases.push(this);
        return {
          fillStyle: '',
          fillRect: fillRectMock,
          clearRect: vi.fn(),
        };
      },
    });

    const fakeSession: PdfRasterSessionLike = {
      openDocument: () => ({
        promise: Promise.resolve({
          numPages: 1,
          getPage: async () => ({
            getViewport: () => ({ width: 40, height: 60 }),
            render: renderSpy,
            cleanup: cleanupMock,
          }),
        }),
      }),
      destroy: destroyMock,
    };

    try {
      const callerError = new Error('Downstream OCR worker crashed');
      await expect(
        forEachPdfPageRasterized(
          new Uint8Array([0x25, 0x50, 0x44, 0x46]),
          [1],
          { isMobile: false, targetDpi: 150, createSession: async () => fakeSession },
          async () => {
            throw callerError;
          },
        ),
      ).rejects.toBe(callerError);

      expect(fillRectMock).toHaveBeenCalledWith(0, 0, 40, 60);
      expect(renderSpy).toHaveBeenCalledWith(expect.objectContaining({ background: '#ffffff' }));
      expect(observedCanvases[0]?.width).toBe(0);
      expect(observedCanvases[0]?.height).toBe(0);
      expect(cleanupMock).toHaveBeenCalledTimes(1);
      expect(destroyMock).toHaveBeenCalledTimes(1);

      // Verify onPage can call releasePage() early (freeing canvas & page before async work) without double cleanup
      cleanupMock.mockClear();
      let freedBeforeAsyncFinished = false;
      await forEachPdfPageRasterized(
        new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        [1],
        { isMobile: false, targetDpi: 150, createSession: async () => fakeSession },
        async (_pageNumber, canvas, _index, _total, releasePage) => {
          expect(canvas.width).toBe(40);
          releasePage();
          freedBeforeAsyncFinished = canvas.width === 0 && cleanupMock.mock.calls.length === 1;
          await Promise.resolve();
        },
      );
      expect(freedBeforeAsyncFinished).toBe(true);
      expect(cleanupMock).toHaveBeenCalledTimes(1);

      // Verify PDF open errors DO get mapped to PdfEngineError
      const badSession: PdfRasterSessionLike = {
        openDocument: () => ({
          promise: Promise.reject(Object.assign(new Error('bad'), { name: 'InvalidPDFException' })),
        }),
        destroy: destroyMock,
      };
      await expect(
        forEachPdfPageRasterized(
          new Uint8Array([0]),
          [1],
          { isMobile: false, createSession: async () => badSession },
          async () => {},
        ),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof PdfEngineError && err.code === 'INVALID_PDF',
      );
    } finally {
      if (origGetContext) {
        Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
      }
    }
  });
});
