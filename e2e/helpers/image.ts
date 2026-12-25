import { Buffer } from 'node:buffer';
import type { Page } from '@playwright/test';

/**
 * Injects a minimal valid TIFF/EXIF APP1 segment right after the JPEG SOI marker (FF D8)
 * of a browser-encoded JPEG for EXIF inspection and stripping E2E verification.
 */
export function injectMinimalExifIntoJpeg(
  jpegBytes: Buffer,
  options: { readonly make?: string; readonly model?: string } = {},
): Buffer {
  const makeStr = Buffer.from(`${options.make ?? 'TestCam'}\0`, 'ascii');
  const modelStr = Buffer.from(`${options.model ?? 'PrivacyOne'}\0`, 'ascii');
  // Header (8) + Count (2) + 2 entries (24) + NextIFD (4) = 38 bytes
  const makeOffset = 38;
  const modelOffset = makeOffset + makeStr.length;
  const tiff = Buffer.alloc(modelOffset + modelStr.length);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4); // IFD0 offset
  tiff.writeUInt16LE(2, 8); // 2 entries
  // Entry 1: Make (0x010F), ASCII (2)
  tiff.writeUInt16LE(0x010f, 10);
  tiff.writeUInt16LE(2, 12);
  tiff.writeUInt32LE(makeStr.length, 14);
  tiff.writeUInt32LE(makeOffset, 18);
  // Entry 2: Model (0x0110), ASCII (2)
  tiff.writeUInt16LE(0x0110, 22);
  tiff.writeUInt16LE(2, 24);
  tiff.writeUInt32LE(modelStr.length, 26);
  tiff.writeUInt32LE(modelOffset, 30);
  // Next IFD = 0
  tiff.writeUInt32LE(0, 34);
  makeStr.copy(tiff, makeOffset);
  modelStr.copy(tiff, modelOffset);

  const exifHeader = Buffer.from('Exif\0\0', 'ascii');
  const app1Payload = Buffer.concat([exifHeader, tiff]);
  const app1 = Buffer.alloc(4 + app1Payload.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(app1Payload.length + 2, 2);
  app1Payload.copy(app1, 4);

  return Buffer.concat([jpegBytes.subarray(0, 2), app1, jpegBytes.subarray(2)]);
}

/**
 * Decodes an exported PNG/JPEG/WebP buffer inside the browser page to verify exact output dimensions.
 */
export async function readImageDimensions(
  page: Page,
  imageBytes: Buffer,
  mime: 'image/jpeg' | 'image/png' | 'image/webp',
): Promise<{ readonly width: number; readonly height: number }> {
  return page.evaluate(
    async ({ raw, contentType }) => {
      const blob = new Blob([new Uint8Array(raw)], { type: contentType });
      const url = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.addEventListener('load', () => resolve(el), { once: true });
          el.addEventListener('error', () => reject(new Error(`Could not decode ${contentType}`)), {
            once: true,
          });
          el.src = url;
        });
        return { width: img.naturalWidth, height: img.naturalHeight };
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    { raw: Array.from(imageBytes), contentType: mime },
  );
}
