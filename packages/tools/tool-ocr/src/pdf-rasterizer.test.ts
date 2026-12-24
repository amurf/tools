import { describe, expect, it, vi } from 'vite-plus/test';

const destroyMock = vi.fn(async () => {});
const cleanupMock = vi.fn();

vi.mock('@suite/engine-pdf', () => ({
  computePdfRasterScale: () => 1,
  computePdfThumbnailScale: () => 1,
  createEphemeralPdfSession: async () => ({
    openDocument: () => ({
      promise: Promise.resolve({
        numPages: 1,
        getPage: async () => ({
          getViewport: () => ({ width: 20, height: 20 }),
          render: () => ({ promise: Promise.resolve() }),
          cleanup: cleanupMock,
        }),
      }),
    }),
    destroy: destroyMock,
  }),
}));

import { rasterizePdfPagesSequentially } from './pdf-rasterizer.ts';

describe('pdf-rasterizer', () => {
  it('propagates onPage OCR errors without misclassifying them as invalid PDF errors', async () => {
    destroyMock.mockClear();
    cleanupMock.mockClear();

    const origGetContext = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'getContext',
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: vi.fn(() => ({
        fillStyle: '#ffffff',
        fillRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        drawImage: vi.fn(),
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(255),
        }),
      })),
    });

    try {
      const workerBoom = new Error('Tesseract worker crashed unexpectedly');
      await expect(
        rasterizePdfPagesSequentially(
          new Uint8Array([0x25, 0x50, 0x44, 0x46]),
          [1],
          {
            isMobile: false,
            rotation: 0,
            cropRect: null,
            grayscaleContrast: false,
          },
          async () => {
            throw workerBoom;
          },
        ),
      ).rejects.toBe(workerBoom);

      expect(cleanupMock).toHaveBeenCalledTimes(1);
      expect(destroyMock).toHaveBeenCalledTimes(1);
    } finally {
      if (origGetContext) {
        Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
      }
    }
  });
});
