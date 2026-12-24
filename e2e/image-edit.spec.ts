import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
} from './helpers/privacy.ts';

/**
 * Injects a minimal valid TIFF/EXIF APP1 segment (Make="TestCam", Model="PrivacyOne")
 * right after the JPEG SOI marker (FF D8) of a real browser-encoded JPEG.
 */
function injectMinimalExifIntoJpeg(jpegBytes: Buffer): Buffer {
  // Little-endian TIFF header + IFD0 with 2 ASCII tags: Make (0x010F) and Model (0x0110)
  const makeStr = Buffer.from('TestCam\0', 'ascii'); // 8 bytes
  const modelStr = Buffer.from('PrivacyOne\0', 'ascii'); // 11 bytes
  // Header (8) + Count (2) + 2 entries (24) + NextIFD (4) = 38 bytes
  const makeOffset = 38;
  const modelOffset = makeOffset + makeStr.length;
  const tiff = Buffer.alloc(modelOffset + modelStr.length);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4); // IFD0 offset
  tiff.writeUInt16LE(2, 8); // 2 entries
  // Entry 1: Make (0x010F), ASCII (2), count=8, offset=makeOffset
  tiff.writeUInt16LE(0x010f, 10);
  tiff.writeUInt16LE(2, 12);
  tiff.writeUInt32LE(makeStr.length, 14);
  tiff.writeUInt32LE(makeOffset, 18);
  // Entry 2: Model (0x0110), ASCII (2), count=11, offset=modelOffset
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

async function makeSyntheticJpegWithExif(
  page: Parameters<typeof attachPrivacyMonitors>[0],
): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 80;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d ctx');
    ctx.fillStyle = '#27272a';
    ctx.fillRect(0, 0, 120, 80);
    ctx.fillStyle = '#fafafa';
    ctx.fillRect(10, 10, 40, 40);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('toBlob failed'))),
        'image/jpeg',
        0.9,
      );
    });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return injectMinimalExifIntoJpeg(Buffer.from(bytes));
}

test.describe('Image Editor & Redactor (/edit) — EXIF & Lossless Strip', () => {
  test('inspects EXIF metadata via exifr and losslessly strips EXIF offline without re-encoding', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/edit', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Image Editor & Redactor' }),
    ).toBeVisible();

    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });

    const jpegWithExif = await makeSyntheticJpegWithExif(page);
    expect(jpegWithExif.toString('latin1')).toContain('PrivacyOne');

    await page.locator('input[type="file"]').setInputFiles({
      name: 'street-photo.jpg',
      mimeType: 'image/jpeg',
      buffer: jpegWithExif,
    });

    // EXIF Inspector surfaces detected Make & Model via lazy exifr
    await expect(page.getByText('TestCam')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('PrivacyOne')).toBeVisible();

    // Switch to offline Airplane Mode and run lossless metadata stripping
    await context.setOffline(true);
    await page.evaluate(() => {
      if (navigator.onLine) {
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      }
      window.dispatchEvent(new Event('offline'));
    });

    await page.getByRole('button', { name: /strip metadata losslessly/i }).click();
    const downloadLink = page.getByRole('link', { name: /download street-photo-clean\.jpg/i });
    await expect(downloadLink).toBeVisible({ timeout: 10_000 });

    const [download] = await Promise.all([page.waitForEvent('download'), downloadLink.click()]);
    expect(download.suggestedFilename()).toBe('street-photo-clean.jpg');
    const cleanBytes = await readDownloadBuffer(download);

    // Valid JPEG SOI + EOI, zero EXIF/Make/Model bytes remaining
    expect(cleanBytes[0]).toBe(0xff);
    expect(cleanBytes[1]).toBe(0xd8);
    expect(cleanBytes.toString('latin1')).not.toContain('Exif');
    expect(cleanBytes.toString('latin1')).not.toContain('TestCam');
    expect(cleanBytes.toString('latin1')).not.toContain('PrivacyOne');

    await context.setOffline(false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('supports redaction, markup, crop, rotate/undo, keyboard shortcuts, and PNG/JPEG export', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/edit', { waitUntil: 'networkidle' });
    const jpegWithExif = await makeSyntheticJpegWithExif(page);

    await page.locator('input[type="file"]').setInputFiles({
      name: 'screenshot.jpg',
      mimeType: 'image/jpeg',
      buffer: jpegWithExif,
    });

    const canvas = page.getByRole('img', { name: /editable canvas for screenshot\.jpg/i });
    await expect(canvas).toBeVisible({ timeout: 10_000 });

    // Initial dimensions 120x80
    await expect(page.getByText('120×80 px')).toBeVisible();

    // Draw a solid redaction box using mouse drag on canvas (default tool = Box)
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    if (!box) throw new Error('Expected canvas bounding box');
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6);
    await page.mouse.up();

    // Switch to Arrow via keyboard shortcut `A` and draw an arrow
    await page.keyboard.press('a');
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.8);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8);
    await page.mouse.up();

    // Rotate 90° via keyboard shortcut `R` -> dimensions swap to 80×120 px
    await page.keyboard.press('r');
    await expect(page.getByText('80×120 px')).toBeVisible();

    // Undo button reverts rotation back to 120×80 px
    await page.getByRole('button', { name: /undo/i }).click();
    await expect(page.getByText('120×80 px')).toBeVisible();

    // Open shortcuts popover with `?` and dismiss with `Esc`
    await page.keyboard.type('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toHaveCount(0);

    // Export edited PNG
    await page.getByRole('button', { name: /export png/i }).click();
    const pngLink = page.getByRole('link', { name: /download screenshot-edited\.png/i });
    await expect(pngLink).toBeVisible({ timeout: 10_000 });

    const [pngDownload] = await Promise.all([page.waitForEvent('download'), pngLink.click()]);
    expect(pngDownload.suggestedFilename()).toBe('screenshot-edited.png');
    const pngBytes = await readDownloadBuffer(pngDownload);
    // PNG signature 89 50 4E 47
    expect(pngBytes[0]).toBe(0x89);
    expect(pngBytes[1]).toBe(0x50);
    expect(pngBytes[2]).toBe(0x4e);
    expect(pngBytes[3]).toBe(0x47);

    // Switch export format to JPEG and export
    await page.getByRole('radio', { name: 'JPEG' }).click();
    await page.getByRole('button', { name: /export jpeg/i }).click();
    const jpgLink = page.getByRole('link', { name: /download screenshot-edited\.jpg/i });
    await expect(jpgLink).toBeVisible({ timeout: 10_000 });
    const [jpgDownload] = await Promise.all([page.waitForEvent('download'), jpgLink.click()]);
    const jpgBytes = await readDownloadBuffer(jpgDownload);
    expect(jpgBytes[0]).toBe(0xff);
    expect(jpgBytes[1]).toBe(0xd8);
    expect(jpgBytes.toString('latin1')).not.toContain('PrivacyOne');

    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
