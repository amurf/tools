import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import { injectMinimalExifIntoJpeg, readImageDimensions } from './helpers/image.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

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

    await page.getByLabel('Choose image', { exact: true }).setInputFiles({
      name: 'street-photo.jpg',
      mimeType: 'image/jpeg',
      buffer: jpegWithExif,
    });

    // EXIF disclosure surfaces summary first, expanding to reveal detected Make & Model via lazy exifr
    const exifToggle = page.getByRole('button', { name: /exif & gps/i });
    await expect(exifToggle).toContainText(/2 tags/i, { timeout: 10_000 });
    await expect(page.getByText('TestCam')).toHaveCount(0);
    await exifToggle.click();
    await expect(page.getByText('TestCam')).toBeVisible();
    await expect(page.getByText('PrivacyOne')).toBeVisible();

    // Switch to offline Airplane Mode and run 1-click lossless metadata stripping
    await setOfflineMode(context, page, true);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /strip metadata losslessly/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('street-photo-clean.jpg');
    const cleanBytes = await readDownloadBuffer(download);

    // Valid JPEG SOI + EOI, smaller than EXIF input, zero EXIF/Make/Model bytes remaining
    expect(cleanBytes[0]).toBe(0xff);
    expect(cleanBytes[1]).toBe(0xd8);
    expect(cleanBytes[cleanBytes.length - 2]).toBe(0xff);
    expect(cleanBytes[cleanBytes.length - 1]).toBe(0xd9);
    expect(cleanBytes.byteLength).toBeLessThan(jpegWithExif.byteLength);
    expect(cleanBytes.toString('latin1')).not.toContain('Exif');
    expect(cleanBytes.toString('latin1')).not.toContain('TestCam');
    expect(cleanBytes.toString('latin1')).not.toContain('PrivacyOne');

    await setOfflineMode(context, page, false);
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

    await page.getByLabel('Choose image', { exact: true }).setInputFiles({
      name: 'screenshot.jpg',
      mimeType: 'image/jpeg',
      buffer: jpegWithExif,
    });

    const canvas = page.getByRole('img', { name: /editable canvas for screenshot\.jpg/i });
    await expect(canvas).toBeVisible({ timeout: 10_000 });

    // Initial dimensions 120x80
    await expect(page.getByText('120×80 px')).toBeVisible();

    // Draw a solid redaction box using mouse drag on canvas (default tool = Box)
    const undoBtn = page.getByRole('button', { name: /undo/i });
    await expect(undoBtn).toBeDisabled();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    if (!box) throw new Error('Expected canvas bounding box');
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6);
    await page.mouse.up();
    await expect(undoBtn).toBeEnabled();

    // Switch to Arrow via keyboard shortcut `A` and draw an arrow
    await page.keyboard.press('a');
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.8);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8);
    await page.mouse.up();

    // Crop via keyboard shortcut `C`, drag a sub-region, and apply crop -> dimensions shrink below 120x80
    await page.keyboard.press('c');
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6);
    await page.mouse.up();
    await page.getByRole('button', { name: 'Apply crop' }).click();
    await expect(page.getByText('120×80 px')).toHaveCount(0);

    // Undo reverts crop back to 120×80 px
    await undoBtn.click();
    await expect(page.getByText('120×80 px')).toBeVisible();

    // Rotate 90° via keyboard shortcut `R` -> dimensions swap to 80×120 px
    await page.keyboard.press('r');
    await expect(page.getByText('80×120 px')).toBeVisible();

    // Undo button reverts rotation back to 120×80 px
    await undoBtn.click();
    await expect(page.getByText('120×80 px')).toBeVisible();

    // Open shortcuts popover with `?` and dismiss with `Esc`
    await page.keyboard.type('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toHaveCount(0);

    // 1-click export edited PNG
    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export png/i }).click(),
    ]);
    expect(pngDownload.suggestedFilename()).toBe('screenshot-edited.png');
    const pngBytes = await readDownloadBuffer(pngDownload);
    expect(Array.from(pngBytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(await readImageDimensions(page, pngBytes, 'image/png')).toEqual({
      width: 120,
      height: 80,
    });

    // Switch export format to JPEG and 1-click export
    await page.getByRole('radio', { name: 'JPEG' }).click();
    const [jpgDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export jpeg/i }).click(),
    ]);
    expect(jpgDownload.suggestedFilename()).toBe('screenshot-edited.jpg');
    const jpgBytes = await readDownloadBuffer(jpgDownload);
    expect(jpgBytes[0]).toBe(0xff);
    expect(jpgBytes[1]).toBe(0xd8);
    expect(jpgBytes.toString('latin1')).not.toContain('PrivacyOne');

    // Reset returns cleanly to Stage 1
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop an image to edit or redact')).toBeVisible();

    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
