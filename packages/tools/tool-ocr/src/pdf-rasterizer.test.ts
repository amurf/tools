// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

const releasePageSpy = vi.fn();

const forEachSpy = vi.fn(
  async (
    _bytes: Uint8Array,
    pageNumbers: readonly number[],
    _options: unknown,
    onPage: (
      pageNumber: number,
      canvas: HTMLCanvasElement,
      index: number,
      total: number,
      releasePage: () => void,
    ) => Promise<void>,
  ) => {
    const canvas = document.createElement('canvas');
    canvas.width = 20;
    canvas.height = 20;
    await onPage(pageNumbers[0] ?? 1, canvas, 0, pageNumbers.length, releasePageSpy);
  },
);

vi.mock('@suite/engine-pdf', () => ({
  forEachPdfPageRasterized: forEachSpy,
}));

import { rasterizePdfPagesSequentially } from './pdf-rasterizer.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('pdf-rasterizer', () => {
  it('releases the PDF canvas before OCR runs and propagates onPage errors verbatim', async () => {
    forEachSpy.mockClear();
    releasePageSpy.mockClear();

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
            expect(releasePageSpy).toHaveBeenCalledTimes(1);
            throw workerBoom;
          },
        ),
      ).rejects.toBe(workerBoom);

      expect(forEachSpy).toHaveBeenCalledTimes(1);
    } finally {
      if (origGetContext) {
        Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
      } else {
        Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
      }
    }
  });
});
