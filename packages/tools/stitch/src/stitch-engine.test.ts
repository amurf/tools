// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vite-plus/test';
import { PAPER_DIMENSIONS_PT } from './stitch-layout.ts';
import {
  buildStitchFilename,
  computePdfPageDimensionsPt,
  exportStitchedImage,
  exportStitchedPdf,
  hasExifOrTextMetadataMarkers,
  resolveEffectiveBackground,
} from './stitch-engine.ts';

/**
 * Valid 1x1 opaque red PNG bytes (67 bytes, verified CRC/IDAT).
 */
const MINIMAL_1X1_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

/**
 * Minimal clean JPEG bytes (SOI + APP0 JFIF + EOI) for metadata marker checks.
 */
const MINIMAL_CLEAN_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

function encodeAscii(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function decodeLatin1(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(bytes);
}

function injectExifApp1(jpeg: Uint8Array): Uint8Array {
  const payload = encodeAscii('Exif\0\0II*\0TestCamGPS');
  const app1 = new Uint8Array(4 + payload.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1[2] = ((payload.length + 2) >> 8) & 0xff;
  app1[3] = (payload.length + 2) & 0xff;
  app1.set(payload, 4);
  const out = new Uint8Array(jpeg.length + app1.length);
  out.set(jpeg.subarray(0, 2), 0);
  out.set(app1, 2);
  out.set(jpeg.subarray(2), 2 + app1.length);
  return out;
}

describe('stitch engine export, EXIF hygiene, and metadata-free PDF output', () => {
  it('builds deterministic filenames and resolves opaque backgrounds for JPEG, PDF, and ID sheets', () => {
    expect(buildStitchFilename('vertical', 'png')).toBe('stitched-vertical.png');
    expect(buildStitchFilename('horizontal', 'jpeg')).toBe('stitched-side-by-side.jpg');
    expect(buildStitchFilename('grid', 'png')).toBe('photo-grid.png');
    expect(buildStitchFilename('id-sheet', 'pdf')).toBe('id-card-sheet.pdf');

    expect(resolveEffectiveBackground('transparent', 'png', 'vertical')).toBe('transparent');
    expect(resolveEffectiveBackground('transparent', 'jpeg', 'vertical')).toBe('white');
    expect(resolveEffectiveBackground('transparent', 'pdf', 'vertical')).toBe('white');
    expect(resolveEffectiveBackground('dark', 'png', 'id-sheet')).toBe('white');
  });

  it('computes PDF page dimensions for A4, US Letter, and Match Canvas (clamped to PDF spec limit)', () => {
    expect(computePdfPageDimensionsPt(2480, 3508, 'a4')).toEqual(PAPER_DIMENSIONS_PT.a4);
    expect(computePdfPageDimensionsPt(2550, 3300, 'letter')).toEqual(PAPER_DIMENSIONS_PT.letter);

    const matched = computePdfPageDimensionsPt(800, 1600, 'match-canvas');
    expect(matched.width).toBeCloseTo(600, 2);
    expect(matched.height).toBeCloseTo(1200, 2);

    // Tall strip exceeding 14,400 pt PDF limit clamps proportionally
    const huge = computePdfPageDimensionsPt(1200, 30000, 'match-canvas');
    expect(huge.height).toBeLessThanOrEqual(14_400);
    expect(Math.abs(huge.width / huge.height - 1200 / 30000)).toBeLessThan(0.001);
  });

  it('detects EXIF APP1 / PNG metadata markers vs clean Canvas outputs', () => {
    expect(hasExifOrTextMetadataMarkers(MINIMAL_1X1_PNG)).toBe(false);
    expect(hasExifOrTextMetadataMarkers(MINIMAL_CLEAN_JPEG)).toBe(false);
    expect(hasExifOrTextMetadataMarkers(injectExifApp1(MINIMAL_CLEAN_JPEG))).toBe(true);
  });

  it('exports a clean single-page PDF with Info and XMP metadata completely stripped', async () => {
    const result = await exportStitchedPdf({
      imageBytes: MINIMAL_1X1_PNG,
      mime: 'image/png',
      canvasWidth: 2480,
      canvasHeight: 3508,
      pageSize: 'a4',
      layoutMode: 'id-sheet',
    });

    expect(result.pageWidthPt).toBeCloseTo(PAPER_DIMENSIONS_PT.a4.width, 1);
    expect(result.pageHeightPt).toBeCloseTo(PAPER_DIMENSIONS_PT.a4.height, 1);

    const pdfLatin1 = decodeLatin1(result.bytes);
    expect(pdfLatin1.startsWith('%PDF-')).toBe(true);
    // Verify Info/XMP metadata is stripped
    expect(pdfLatin1).not.toContain('pdf-lib');
    expect(pdfLatin1).not.toContain('/Metadata');
    expect(pdfLatin1).not.toContain('/Producer');
    expect(pdfLatin1).not.toContain('/Creator');
    expect(pdfLatin1).not.toContain('/Author');
  });

  it('strips EXIF/eXIf metadata and releases temporary offscreen canvases immediately after exporting PNG and JPEG', async () => {
    const usedCanvases: HTMLCanvasElement[] = [];
    const origGetContext = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'getContext',
    );
    const origToBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob');

    // Inject an eXIf chunk before IEND in MINIMAL_1X1_PNG and an APP1 Exif segment in MINIMAL_CLEAN_JPEG
    const iendOffset = MINIMAL_1X1_PNG.byteLength - 12;
    const exifChunk = new Uint8Array([
      0x00, 0x00, 0x00, 0x04, 0x65, 0x58, 0x49, 0x66, 0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00,
      0x00,
    ]);
    const dirtyPng = new Uint8Array(MINIMAL_1X1_PNG.byteLength + exifChunk.byteLength);
    dirtyPng.set(MINIMAL_1X1_PNG.subarray(0, iendOffset), 0);
    dirtyPng.set(exifChunk, iendOffset);
    dirtyPng.set(MINIMAL_1X1_PNG.subarray(iendOffset), iendOffset + exifChunk.byteLength);

    const app1Exif = new Uint8Array([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
    const dirtyJpeg = new Uint8Array(MINIMAL_CLEAN_JPEG.byteLength + app1Exif.byteLength);
    dirtyJpeg.set(MINIMAL_CLEAN_JPEG.subarray(0, 2), 0);
    dirtyJpeg.set(app1Exif, 2);
    dirtyJpeg.set(MINIMAL_CLEAN_JPEG.subarray(2), 2 + app1Exif.byteLength);

    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value() {
        if (this instanceof HTMLCanvasElement) {
          usedCanvases.push(this);
        }
        return {
          clearRect: vi.fn(),
          fillRect: vi.fn(),
          drawImage: vi.fn(),
          save: vi.fn(),
          restore: vi.fn(),
          beginPath: vi.fn(),
          rect: vi.fn(),
          clip: vi.fn(),
          translate: vi.fn(),
          rotate: vi.fn(),
          fillStyle: '#ffffff',
        };
      },
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value(cb: BlobCallback, type?: string) {
        const bytes = type === 'image/jpeg' ? dirtyJpeg : dirtyPng;
        cb(new Blob([bytes], { type: type ?? 'image/png' }));
      },
    });

    try {
      const fakeImg = document.createElement('img');
      const items = [
        { id: '1', naturalWidth: 300, naturalHeight: 200, rotation: 0 as const },
        { id: '2', naturalWidth: 300, naturalHeight: 200, rotation: 90 as const },
      ];
      const imgMap = new Map([
        ['1', fakeImg],
        ['2', fakeImg],
      ]);
      const layoutOpts = {
        mode: 'vertical' as const,
        gapPx: 0,
        marginPx: 0,
        gridColumns: 2 as const,
        idSheetPaper: 'a4' as const,
        idSheetSizing: 'iso-id1' as const,
        seamTrims: [],
        isMobile: false,
        background: 'white' as const,
      };

      const jpegExport = await exportStitchedImage(items, imgMap, layoutOpts, 'jpeg', 90);
      expect(jpegExport.mime).toBe('image/jpeg');
      expect(hasExifOrTextMetadataMarkers(jpegExport.bytes)).toBe(false);
      expect(jpegExport.bytes.byteLength).toBe(MINIMAL_CLEAN_JPEG.byteLength);

      const pngExport = await exportStitchedImage(items, imgMap, layoutOpts, 'png', 90);
      expect(pngExport.mime).toBe('image/png');
      expect(hasExifOrTextMetadataMarkers(pngExport.bytes)).toBe(false);
      expect(pngExport.bytes.byteLength).toBe(MINIMAL_1X1_PNG.byteLength);

      expect(usedCanvases.length).toBeGreaterThanOrEqual(2);
      // Every temporary canvas must be zeroed immediately after export
      for (const c of usedCanvases) {
        expect(c.width).toBe(0);
        expect(c.height).toBe(0);
      }
    } finally {
      if (origGetContext) {
        Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
      } else {
        Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
      }
      if (origToBlob) {
        Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', origToBlob);
      } else {
        Reflect.deleteProperty(HTMLCanvasElement.prototype, 'toBlob');
      }
    }
  });
});
