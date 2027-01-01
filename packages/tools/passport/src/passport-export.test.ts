import { describe, expect, it } from 'vite-plus/test';
import { getPrintSheetById } from './passport-presets.ts';
import { encodeJpegToTargetBytes, exportPrintSheetPdf } from './passport-export.ts';

/**
 * Builds a minimal syntactically valid JPEG stream with APP0 (JFIF), APP1 (Exif + GPS + Make),
 * COM comment, SOF0, SOS scan data, and EOI.
 */
function buildSyntheticJpegWithExif(): Uint8Array {
  const soi = [0xff, 0xd8];
  // APP0 JFIF segment
  const app0Payload = [
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ];
  const app0Len = app0Payload.length + 2;
  const app0 = [0xff, 0xe0, (app0Len >> 8) & 0xff, app0Len & 0xff, ...app0Payload];

  // APP1 EXIF/GPS segment
  const exifText = new TextEncoder().encode('Exif\0\0TestCamera GPSLatitude 37.7749');
  const app1Len = exifText.length + 2;
  const app1 = [0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff, ...exifText];

  // COM comment segment
  const comText = new TextEncoder().encode('PrivateComment');
  const comLen = comText.length + 2;
  const com = [0xff, 0xfe, (comLen >> 8) & 0xff, comLen & 0xff, ...comText];

  // Minimal SOF0 (1x1 grayscale) + SOS + scan data + EOI
  const sof0 = [0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00];
  const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0x7f];
  const eoi = [0xff, 0xd9];

  return new Uint8Array([...soi, ...app0, ...app1, ...com, ...sof0, ...sos, ...eoi]);
}

describe('binary-search JPEG portal KB targeting', () => {
  it('finds the highest quality strictly <= targetBytes using binary search', async () => {
    const calledQualities: number[] = [];
    // Monotonic size model: quality q produces 4000 * q bytes (q=60 -> 240,000 B; q=61 -> 244,000 B)
    const encodeAtQuality = async (quality: number): Promise<Uint8Array> => {
      calledQualities.push(quality);
      return new Uint8Array(quality * 4000);
    };

    const targetBytes = 240 * 1024; // 245,760 bytes -> q=61 gives 244,000 <= 245,760; q=62 gives 248,000
    const result = await encodeJpegToTargetBytes({
      targetBytes,
      encodeAtQuality,
      minQuality: 15,
      maxQuality: 94,
    });

    expect(result.metTarget).toBe(true);
    expect(result.quality).toBe(61);
    expect(result.bytes.byteLength).toBeLessThanOrEqual(targetBytes);
    expect(result.bytes.byteLength).toBe(61 * 4000);
    expect(result.usedFallbackEncoder).toBe(false);
    // Logarithmic search: 1 initial check + ceil(log2(79)) <= 9 attempts
    expect(calledQualities.length).toBeLessThanOrEqual(9);
  });

  it('returns immediately at maxQuality when output already fits under targetBytes', async () => {
    let calls = 0;
    const result = await encodeJpegToTargetBytes({
      targetBytes: 240 * 1024,
      encodeAtQuality: async () => {
        calls += 1;
        return new Uint8Array(95_000);
      },
      minQuality: 15,
      maxQuality: 92,
    });

    expect(calls).toBe(1);
    expect(result.metTarget).toBe(true);
    expect(result.quality).toBe(92);
    expect(result.bytes.byteLength).toBe(95_000);
  });

  it('uses optional fallback encoder (MozJPEG) when primary encoder exceeds targetBytes at minQuality', async () => {
    const result = await encodeJpegToTargetBytes({
      targetBytes: 50_000,
      // Primary always produces > 80 KB
      encodeAtQuality: async (q) => new Uint8Array(80_000 + q * 1000),
      // Fallback (MozJPEG) achieves <= 50 KB at q <= 40
      fallbackEncodeAtQuality: async (q) => new Uint8Array(10_000 + q * 1000),
      minQuality: 15,
      maxQuality: 90,
    });

    expect(result.metTarget).toBe(true);
    expect(result.usedFallbackEncoder).toBe(true);
    expect(result.quality).toBe(40);
    expect(result.bytes.byteLength).toBeLessThanOrEqual(50_000);
  });

  it('returns smallest achievable output with metTarget=false when target is unattainable', async () => {
    const result = await encodeJpegToTargetBytes({
      targetBytes: 1_000,
      encodeAtQuality: async (q) => new Uint8Array(10_000 + q * 500),
      minQuality: 15,
      maxQuality: 90,
    });

    expect(result.metTarget).toBe(false);
    expect(result.quality).toBe(15);
    expect(result.bytes.byteLength).toBe(17_500);
  });
});

describe('zero EXIF/GPS JPEG stripping', () => {
  it('strips APP1 EXIF/GPS and COM segments while keeping valid JPEG structure', async () => {
    const { stripImageMetadataLossless } = await import('@tools/engine-image');
    const dirty = buildSyntheticJpegWithExif();
    expect(new TextDecoder('latin1').decode(dirty)).toContain('TestCamera');
    expect(new TextDecoder('latin1').decode(dirty)).toContain('GPSLatitude');
    expect(new TextDecoder('latin1').decode(dirty)).toContain('PrivateComment');

    const stripped = stripImageMetadataLossless(dirty);
    expect(stripped.strippedSegments.length).toBeGreaterThan(0);
    const clean = stripped.bytes;
    expect(clean[0]).toBe(0xff);
    expect(clean[1]).toBe(0xd8);
    expect(clean[clean.length - 2]).toBe(0xff);
    expect(clean[clean.length - 1]).toBe(0xd9);
    expect(stripImageMetadataLossless(clean).strippedSegments).toEqual([]);

    const cleanAscii = new TextDecoder('latin1').decode(clean);
    expect(cleanAscii).toContain('JFIF');
    expect(cleanAscii).not.toContain('Exif');
    expect(cleanAscii).not.toContain('TestCamera');
    expect(cleanAscii).not.toContain('GPSLatitude');
    expect(cleanAscii).not.toContain('PrivateComment');
  });
});

describe('300 DPI print sheet PDF export', () => {
  it('embeds a sheet JPEG into an exact physical-dimension PDF with stripped metadata', async () => {
    // 1x1 valid minimal JPEG (SOI + DQT + SOF0 + DHT + SOS + EOI)
    const minimalValidJpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00,
      0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06,
      0x05, 0x08, 0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b,
      0x0c, 0x19, 0x12, 0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20,
      0x24, 0x2e, 0x27, 0x20, 0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29, 0x2c, 0x30, 0x31,
      0x34, 0x34, 0x34, 0x1f, 0x27, 0x39, 0x3d, 0x38, 0x32, 0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff,
      0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00,
      0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x09, 0xff, 0xc4, 0x00, 0x14, 0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xda, 0x00, 0x08,
      0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x7f, 0x00, 0xff, 0xd9,
    ]);

    const sheet4x6 = getPrintSheetById('4x6');
    const pdfBytes = await exportPrintSheetPdf(minimalValidJpeg, sheet4x6);

    const header = new TextDecoder('latin1').decode(pdfBytes.subarray(0, 8));
    expect(header.startsWith('%PDF-')).toBe(true);

    // Reload with pdf-lib via engine-pdf to verify exact 4x6 in (288x432 pt) page size & stripped Info/Producer/XMP
    const { loadPdfLib } = await import('@tools/engine-pdf');
    const { PDFDocument, PDFName } = await loadPdfLib();
    const doc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
    expect(doc.getPageCount()).toBe(1);
    const page = doc.getPage(0);
    expect(page.getWidth()).toBeCloseTo(288, 1);
    expect(page.getHeight()).toBeCloseTo(432, 1);
    expect(doc.context.trailerInfo.Info).toBeUndefined();
    expect(doc.catalog.get(PDFName.of('Metadata'))).toBeUndefined();
    expect(doc.getProducer() ?? '').toBe('');
    expect(doc.getCreator() ?? '').toBe('');
    const pdfLatin1 = new TextDecoder('latin1').decode(pdfBytes);
    expect(pdfLatin1).not.toContain('pdf-lib');
  });
});
