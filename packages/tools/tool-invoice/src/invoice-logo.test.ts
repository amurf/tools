import { toExactArrayBuffer } from '@suite/core';
import { describe, expect, it, vi } from 'vite-plus/test';
import {
  computeClampedLogoDimensions,
  detectLogoMime,
  processLogoImage,
  type LogoCanvasLike,
} from './invoice-logo.ts';

// Minimal valid 1x1 clean PNG (zero eXIf/tEXt/iTXt chunks)
const CLEAN_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

/**
 * Builds a synthetic JPEG byte sequence containing an APP1 EXIF segment with camera & GPS text.
 */
function buildJpegWithExifPayload(): Uint8Array {
  const exifPayload = new TextEncoder().encode('Exif\0\0II*\0Canon SecretCam GPS_LAT_33.8688');
  const segLen = exifPayload.byteLength + 2;
  const out = new Uint8Array(2 + 2 + 2 + exifPayload.byteLength + 2);
  let offset = 0;
  // SOI
  out[offset++] = 0xff;
  out[offset++] = 0xd8;
  // APP1 marker
  out[offset++] = 0xff;
  out[offset++] = 0xe1;
  out[offset++] = (segLen >> 8) & 0xff;
  out[offset++] = segLen & 0xff;
  out.set(exifPayload, offset);
  offset += exifPayload.byteLength;
  // EOI
  out[offset++] = 0xff;
  out[offset++] = 0xd9;
  return out;
}

describe('invoice logo EXIF stripping & dimension clamping', () => {
  it('computes clamped logo dimensions preserving aspect ratio without upscaling', () => {
    expect(computeClampedLogoDimensions(2000, 1000)).toEqual({ width: 480, height: 240 });
    expect(computeClampedLogoDimensions(1280, 200)).toEqual({ width: 640, height: 100 });
    expect(computeClampedLogoDimensions(300, 120)).toEqual({ width: 300, height: 120 });
    expect(computeClampedLogoDimensions(100, 600)).toEqual({ width: 40, height: 240 });
  });

  it('detects PNG and JPEG magic signatures and rejects unsupported files', () => {
    expect(detectLogoMime(CLEAN_PNG_BYTES)).toBe('image/png');
    expect(detectLogoMime(buildJpegWithExifPayload())).toBe('image/jpeg');
    expect(detectLogoMime(new TextEncoder().encode('<svg></svg>'))).toBeNull();
  });

  it('re-encodes EXIF-laden JPEG via offscreen canvas to clean PNG, strips EXIF/GPS, clamps size, and zeroes canvas', async () => {
    const jpegWithExif = buildJpegWithExifPayload();
    const rawLatin1Input = new TextDecoder('latin1').decode(jpegWithExif);
    expect(rawLatin1Input).toContain('Exif');
    expect(rawLatin1Input).toContain('Canon SecretCam');
    expect(rawLatin1Input).toContain('GPS_LAT_33.8688');

    const drawImage = vi.fn();
    let recordedWidth = 0;
    let recordedHeight = 0;
    const fakeCanvas: LogoCanvasLike = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage }),
      toBlob: (cb) => {
        recordedWidth = fakeCanvas.width;
        recordedHeight = fakeCanvas.height;
        cb(new Blob([CLEAN_PNG_BYTES], { type: 'image/png' }));
      },
    };

    const file = new File([toExactArrayBuffer(jpegWithExif)], 'company-logo.jpg', {
      type: 'image/jpeg',
    });
    const result = await processLogoImage(file, {
      loadImage: async () => ({ naturalWidth: 1600, naturalHeight: 800 }),
      createCanvas: () => fakeCanvas,
    });

    // Clamped proportionally to <= 640x240 -> 480x240
    expect(recordedWidth).toBe(480);
    expect(recordedHeight).toBe(240);
    expect(result.width).toBe(480);
    expect(result.height).toBe(240);
    expect(result.mime).toBe('image/png');
    expect(drawImage).toHaveBeenCalledTimes(1);

    // Output is valid PNG and contains zero EXIF/camera/GPS data
    expect(Array.from(result.bytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const outLatin1 = new TextDecoder('latin1').decode(result.bytes);
    expect(outLatin1).not.toContain('Exif');
    expect(outLatin1).not.toContain('eXIf');
    expect(outLatin1).not.toContain('Canon SecretCam');
    expect(outLatin1).not.toContain('GPS_LAT_33.8688');

    // Offscreen canvas memory immediately zeroed
    expect(fakeCanvas.width).toBe(0);
    expect(fakeCanvas.height).toBe(0);
  });

  it('rejects non-PNG/JPEG logo files and zeroes canvas on encoding failure', async () => {
    const svgFile = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'logo.svg', {
      type: 'image/svg+xml',
    });
    await expect(processLogoImage(svgFile)).rejects.toThrow(/PNG or JPEG/i);

    const fakeCanvas: LogoCanvasLike = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn() }),
      toBlob: (cb) => cb(null),
    };
    const pngFile = new File([CLEAN_PNG_BYTES], 'logo.png', { type: 'image/png' });
    await expect(
      processLogoImage(pngFile, {
        loadImage: async () => ({ naturalWidth: 200, naturalHeight: 100 }),
        createCanvas: () => fakeCanvas,
      }),
    ).rejects.toThrow(/re-encode/i);
    expect(fakeCanvas.width).toBe(0);
    expect(fakeCanvas.height).toBe(0);
  });
});
