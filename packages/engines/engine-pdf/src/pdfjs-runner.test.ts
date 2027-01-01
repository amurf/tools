// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  PDF_MAX_THUMBNAIL_PIXELS,
  PDF_MOBILE_MAX_RASTER_PIXELS,
  PdfEngineError,
  classifyPdfJsError,
  computePdfPreviewScale,
  computePdfRasterScale,
  computePdfThumbnailScale,
  createMultiDocPdfRasterizer,
  forEachPdfPageRasterized,
  loadPdfLib,
  loadUnencryptedPdfDocument,
  renderPdfPageToBlob,
  renderPdfThumbnailsSequential,
  type PdfRenderSession,
} from './index.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('pdfjs-runner & pdflib-helpers deepened seam', () => {
  it('computes bounded thumbnail, preview, and mobile raster scales with non-zero lower bounds', () => {
    // Small letter page (484,704 px < 0.5 MP) stays unscaled at 1.0; huge page clamps <= 0.5 MP
    expect(computePdfThumbnailScale(612, 792)).toBe(1);
    const largeThumbScale = computePdfThumbnailScale(2000, 3000);
    expect(largeThumbScale).toBeGreaterThan(0.25);
    expect(largeThumbScale).toBeLessThan(1);
    expect(2000 * largeThumbScale * (3000 * largeThumbScale)).toBeLessThanOrEqual(
      PDF_MAX_THUMBNAIL_PIXELS + 5,
    );

    // Standard US Letter fits at full maxWidthPx=1120 scale (~1.83x)
    const letterPreviewScale = computePdfPreviewScale(612, 792, 1120);
    expect(letterPreviewScale).toBeCloseTo(1120 / 612, 4);

    // Oversized architectural sheet (25 MP at 1.0x) and tall narrow banner clamp <= 16 MP while staying positive
    const archPreviewScale = computePdfPreviewScale(5000, 5000, 1120);
    expect(archPreviewScale).toBeGreaterThan(0.2);
    expect(archPreviewScale).toBeLessThan(1);
    expect(5000 * archPreviewScale * (5000 * archPreviewScale)).toBeLessThanOrEqual(
      PDF_MOBILE_MAX_RASTER_PIXELS + 10,
    );

    const bannerPreviewScale = computePdfPreviewScale(612, 15_000, 1120);
    expect(bannerPreviewScale).toBeGreaterThan(1);
    expect(bannerPreviewScale).toBeLessThan(1120 / 612);
    expect(
      Math.round(612 * bannerPreviewScale) * Math.round(15_000 * bannerPreviewScale),
    ).toBeLessThanOrEqual(PDF_MOBILE_MAX_RASTER_PIXELS + 10_000);

    // Desktop honors full DPI; mobile clamps oversized poster <= 16 MP while staying well above 0
    const desktopRaster = computePdfRasterScale(2400, 3200, false, 150);
    expect(desktopRaster).toBeCloseTo(150 / 72, 4);

    const mobileRaster = computePdfRasterScale(2400, 3200, true, 200);
    expect(mobileRaster).toBeGreaterThan(1);
    expect(mobileRaster).toBeLessThan(200 / 72);
    expect(Math.floor(2400 * mobileRaster) * Math.floor(3200 * mobileRaster)).toBeLessThanOrEqual(
      PDF_MOBILE_MAX_RASTER_PIXELS,
    );

    // Architectural sheet (10000x10000 pt) on mobile must strictly respect <= 16 MP (no 0.5 floor blowup)
    const hugeMobileRaster = computePdfRasterScale(10_000, 10_000, true, 150);
    expect(hugeMobileRaster).toBeGreaterThan(0);
    expect(hugeMobileRaster).toBeLessThanOrEqual(0.4);
    expect(
      Math.floor(10_000 * hugeMobileRaster) * Math.floor(10_000 * hugeMobileRaster),
    ).toBeLessThanOrEqual(PDF_MOBILE_MAX_RASTER_PIXELS);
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

  it('loadUnencryptedPdfDocument loads valid PDFs and rejects encrypted PDFs with PdfEngineError', async () => {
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

    await expect(loadUnencryptedPdfDocument(encBytes)).rejects.toMatchObject({
      name: 'PdfEngineError',
      code: 'ENCRYPTED_PDF',
    });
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

    const fakeSession: PdfRenderSession = {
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
      const badSession: PdfRenderSession = {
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
      // Verify unified session port covers renderPdfPageToBlob, 1-based renderPdfThumbnailsSequential, and createMultiDocPdfRasterizer
      const origToBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob');
      Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
        configurable: true,
        value(cb: BlobCallback, type?: string) {
          cb(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: type ?? 'image/jpeg' }));
        },
      });
      try {
        const renderedPages: number[] = [];
        const multiSession: PdfRenderSession = {
          openDocument: () => ({
            promise: Promise.resolve({
              numPages: 2,
              getPage: async (pageNumber) => {
                renderedPages.push(pageNumber);
                return {
                  rotate: 0,
                  getViewport: ({ scale }) => ({ width: 40 * scale, height: 60 * scale }),
                  render: renderSpy,
                  cleanup: cleanupMock,
                };
              },
            }),
          }),
          destroy: destroyMock,
        };

        const blobRes = await renderPdfPageToBlob(new Uint8Array([1]), 2, {
          mime: 'image/jpeg',
          createSession: async () => multiSession,
        });
        expect(blobRes?.blob.type).toBe('image/jpeg');
        expect(renderedPages).toEqual([2]);

        const thumbs: number[] = [];
        await renderPdfThumbnailsSequential(
          new Uint8Array([1]),
          [1, 2],
          (pageNumber) => thumbs.push(pageNumber),
          { createSession: async () => multiSession },
        );
        expect(thumbs).toEqual([1, 2]);

        const multi = await createMultiDocPdfRasterizer(undefined, async () => multiSession);
        try {
          const width = await multi.withRasterizedPage(
            'doc-1',
            new Uint8Array([1]),
            1,
            { isMobile: false, dpi: 72 },
            (ctx) => ctx.width,
          );
          expect(width).toBe(40);
        } finally {
          await multi.cleanup();
        }
      } finally {
        if (origToBlob) {
          Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', origToBlob);
        } else {
          Reflect.deleteProperty(HTMLCanvasElement.prototype, 'toBlob');
        }
      }
    } finally {
      if (origGetContext) {
        Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
      } else {
        Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
      }
    }
  });

  it('passes isEvalSupported: false when opening documents via createEphemeralPdfSession', async () => {
    const getDocumentMock = vi.fn(() => ({
      promise: Promise.resolve({ numPages: 0 }),
      destroy: vi.fn(async () => {}),
    }));
    const workerDestroyMock = vi.fn();

    vi.resetModules();
    vi.doMock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
      GlobalWorkerOptions: { workerSrc: '' },
      PDFWorker: class MockPDFWorker {
        destroy = workerDestroyMock;
      },
      getDocument: getDocumentMock,
    }));
    vi.doMock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({
      default: '/mock-pdf.worker.mjs',
    }));

    try {
      const { createEphemeralPdfSession } = await import('./pdfjs-runner.ts');
      const session = await createEphemeralPdfSession();
      session.openDocument(new Uint8Array([0x25, 0x50, 0x44, 0x46]));

      expect(getDocumentMock).toHaveBeenCalledTimes(1);
      expect(getDocumentMock).toHaveBeenCalledWith(
        expect.objectContaining({
          useSystemFonts: true,
          isEvalSupported: false,
        }),
      );

      await session.destroy();
      expect(workerDestroyMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.doUnmock('pdfjs-dist/legacy/build/pdf.mjs');
      vi.doUnmock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
      vi.resetModules();
    }
  });
});
