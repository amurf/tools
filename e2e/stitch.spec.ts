import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

function injectMinimalExifIntoJpeg(jpegBytes: Buffer): Buffer {
  const makeStr = Buffer.from('StitchCam\0', 'ascii');
  const modelStr = Buffer.from('SecretDevice\0', 'ascii');
  const makeOffset = 38;
  const modelOffset = makeOffset + makeStr.length;
  const tiff = Buffer.alloc(modelOffset + modelStr.length);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x010f, 10);
  tiff.writeUInt16LE(2, 12);
  tiff.writeUInt32LE(makeStr.length, 14);
  tiff.writeUInt32LE(makeOffset, 18);
  tiff.writeUInt16LE(0x0110, 22);
  tiff.writeUInt16LE(2, 24);
  tiff.writeUInt32LE(modelStr.length, 26);
  tiff.writeUInt32LE(modelOffset, 30);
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

async function makeSyntheticJpeg(
  page: Parameters<typeof attachPrivacyMonitors>[0],
  width: number,
  height: number,
  color: string,
  withExif: boolean,
): Promise<Buffer> {
  const bytes = await page.evaluate(
    async ({ w, h, fill }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d ctx');
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#fafafa';
      ctx.fillRect(16, 16, Math.max(10, w - 32), 24);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('toBlob failed'))),
          'image/jpeg',
          0.9,
        );
      });
      canvas.width = 0;
      canvas.height = 0;
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    { w: width, h: height, fill: color },
  );
  const buf = Buffer.from(bytes);
  return withExif ? injectMinimalExifIntoJpeg(buf) : buf;
}

test.describe('Screenshot Stitcher & ID Sheet (/stitch)', () => {
  test('loads 2 images, switches between Vertical Stitch and ID Card Sheet, exports EXIF-free PNG & metadata-free PDF, and Wipes cleanly', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/stitch', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Screenshot Stitcher & ID Sheet' }),
    ).toBeVisible();

    const img1 = await makeSyntheticJpeg(page, 240, 160, '#27272a', true);
    const img2 = await makeSyntheticJpeg(page, 240, 160, '#3f3f46', true);
    expect(img1.toString('latin1')).toContain('SecretDevice');

    await page.getByLabel('Choose images', { exact: true }).setInputFiles([
      { name: 'id-front.jpg', mimeType: 'image/jpeg', buffer: img1 },
      { name: 'id-back.jpg', mimeType: 'image/jpeg', buffer: img2 },
    ]);

    await expect(page.getByRole('img', { name: /stitched preview canvas/i })).toBeVisible({
      timeout: 10_000,
    });
    // Vertical Stitch of two 240x160 images -> 240x320 px
    await expect(page.getByText(/240×320 px/)).toBeVisible();

    // Rotate first image 90° -> 160x240 normalized to 240 width -> 240x360 + 160 = 520 px tall
    await page.getByRole('button', { name: 'Rotate id-front.jpg 90 degrees' }).click();
    await expect(page.getByText(/240×520 px/)).toBeVisible();
    // Rotate 3 more times back to 0° -> 240x320 px
    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: 'Rotate id-front.jpg 90 degrees' }).click();
    }
    await expect(page.getByText(/240×320 px/)).toBeVisible();

    // Export Vertical Stitch as PNG and verify signature + zero EXIF bytes
    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export PNG' }).click(),
    ]);
    expect(pngDownload.suggestedFilename()).toBe('stitched-vertical.png');
    const pngBytes = await readDownloadBuffer(pngDownload);
    expect(pngBytes[0]).toBe(0x89);
    expect(pngBytes[1]).toBe(0x50);
    expect(pngBytes[2]).toBe(0x4e);
    expect(pngBytes[3]).toBe(0x47);
    expect(pngBytes.toString('latin1')).not.toContain('SecretDevice');

    // Switch to ID Card Sheet (Front & Back) mode -> A4 @ 300 DPI (2480x3508 px)
    await page.getByRole('radio', { name: 'ID Sheet' }).click();
    await expect(page.getByText(/2480×3508 px/)).toBeVisible();

    // Switch Export format to PDF and export clean single-page metadata-free PDF
    await page.getByRole('radio', { name: 'PDF' }).click();
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export PDF' }).click(),
    ]);
    expect(pdfDownload.suggestedFilename()).toBe('id-card-sheet.pdf');
    const pdfBytes = await readDownloadBuffer(pdfDownload);
    const pdfText = pdfBytes.toString('latin1');
    expect(pdfText.startsWith('%PDF-')).toBe(true);
    expect(pdfText).not.toContain('/Metadata');
    expect(pdfText).not.toContain('/Producer');
    expect(pdfText).not.toContain('/Creator');
    expect(pdfText).not.toContain('SecretDevice');

    // Open shortcuts popover via `?` and dismiss with `Esc`
    await page.keyboard.type('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toHaveCount(0);

    // Wipe clears state and returns cleanly to Stage 1
    await page.getByRole('button', { name: 'Wipe' }).click();
    await expect(page.getByLabel('Choose images', { exact: true })).toBeVisible();
    await expect(page.getByRole('img', { name: /stitched preview canvas/i })).toHaveCount(0);

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('works completely offline in Airplane Mode after warm-up (PNG & PDF export)', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    // Warm up Standard Tools via /about so /stitch and lazy engines are cached for Airplane Mode
    await page.goto('/about', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });
    await page.reload({ waitUntil: 'networkidle' });

    await page.getByRole('button', { name: /Download all tools for offline use/i }).click();
    await expect(
      page.getByText(/all \d+ (?:standard )?tools, workers, and wasm modules are cached locally/i),
    ).toBeVisible({ timeout: 30_000 });

    // Prepare synthetic images before going offline
    const imgA = await makeSyntheticJpeg(page, 200, 140, '#18181b', true);
    const imgB = await makeSyntheticJpeg(page, 200, 140, '#52525b', true);

    // Enter Airplane Mode
    await setOfflineMode(context, page, true);

    await page.goto('/stitch', { waitUntil: 'load' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Screenshot Stitcher & ID Sheet' }),
    ).toBeVisible();

    await page.getByLabel('Choose images', { exact: true }).setInputFiles([
      { name: 'offline-1.jpg', mimeType: 'image/jpeg', buffer: imgA },
      { name: 'offline-2.jpg', mimeType: 'image/jpeg', buffer: imgB },
    ]);

    await expect(page.getByRole('img', { name: /stitched preview canvas/i })).toBeVisible({
      timeout: 10_000,
    });

    // Export PNG offline
    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export PNG' }).click(),
    ]);
    const pngBytes = await readDownloadBuffer(pngDownload);
    expect(pngBytes[0]).toBe(0x89);
    expect(pngBytes[1]).toBe(0x50);

    // Switch to ID Sheet and export PDF offline
    await page.getByRole('radio', { name: 'ID Sheet' }).click();
    await page.getByRole('radio', { name: 'PDF' }).click();
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export PDF' }).click(),
    ]);
    const pdfBytes = await readDownloadBuffer(pdfDownload);
    expect(pdfBytes.toString('latin1').startsWith('%PDF-')).toBe(true);

    // Wipe cleanly offline
    await page.getByRole('button', { name: 'Wipe' }).click();
    await expect(page.getByLabel('Choose images', { exact: true })).toBeVisible();

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
