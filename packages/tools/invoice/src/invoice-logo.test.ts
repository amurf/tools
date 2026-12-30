import { toExactArrayBuffer } from '@tools/core';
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

  it('re-encodes JPEG via offscreen canvas as PNG at clamped dimensions, revokes temp URL, and zeroes canvas', async () => {
    const jpegWithExif = buildJpegWithExifPayload();
    const fakeImage = { naturalWidth: 1600, naturalHeight: 800 };
    const drawImage = vi.fn();
    let recordedWidth = 0;
    let recordedHeight = 0;
    let requestedMime: string | undefined;
    const fakeCanvas: LogoCanvasLike = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage }),
      toBlob: (cb, type) => {
        recordedWidth = fakeCanvas.width;
        recordedHeight = fakeCanvas.height;
        requestedMime = type;
        cb(new Blob([CLEAN_PNG_BYTES], { type: type ?? 'image/png' }));
      },
    };

    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    try {
      const file = new File([toExactArrayBuffer(jpegWithExif)], 'company-logo.jpg', {
        type: 'image/jpeg',
      });
      const result = await processLogoImage(file, {
        loadImage: async () => fakeImage,
        createCanvas: () => fakeCanvas,
      });

      // Clamped proportionally to <= 640x240 -> 480x240 and drawn via canvas.toBlob('image/png')
      expect(recordedWidth).toBe(480);
      expect(recordedHeight).toBe(240);
      expect(requestedMime).toBe('image/png');
      expect(drawImage).toHaveBeenCalledTimes(1);
      expect(drawImage).toHaveBeenCalledWith(fakeImage, 0, 0, 480, 240);
      expect(result.width).toBe(480);
      expect(result.height).toBe(240);
      expect(result.mime).toBe('image/png');
      expect(result.bytes).toEqual(CLEAN_PNG_BYTES);

      // Offscreen canvas memory and temporary ObjectURL immediately released
      expect(fakeCanvas.width).toBe(0);
      expect(fakeCanvas.height).toBe(0);
      expect(revokeSpy).toHaveBeenCalledTimes(1);
    } finally {
      revokeSpy.mockRestore();
    }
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

  it('strips WebKit-injected PNG eXIf chunks from re-encoded logo output', async () => {
    const pngWithExif = new Uint8Array([
      ...CLEAN_PNG_BYTES.subarray(0, 33),
      0x00,
      0x00,
      0x00,
      0x04,
      0x65,
      0x58,
      0x49,
      0x66,
      0x4d,
      0x4d,
      0x00,
      0x2a,
      0x00,
      0x00,
      0x00,
      0x00,
      ...CLEAN_PNG_BYTES.subarray(33),
    ]);
    const fakeCanvas: LogoCanvasLike = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn() }),
      toBlob: (cb, type) => cb(new Blob([pngWithExif], { type: type ?? 'image/png' })),
    };
    const file = new File([CLEAN_PNG_BYTES], 'logo.png', { type: 'image/png' });
    const result = await processLogoImage(file, {
      loadImage: async () => ({ naturalWidth: 100, naturalHeight: 50 }),
      createCanvas: () => fakeCanvas,
    });
    expect(result.bytes).toEqual(CLEAN_PNG_BYTES);
    expect(new TextDecoder('latin1').decode(result.bytes)).not.toContain('eXIf');
  });
});
