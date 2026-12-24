import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
} from './helpers/privacy.ts';

async function makeSyntheticPngBuffer(
  page: Parameters<typeof attachPrivacyMonitors>[0],
  width = 160,
  height = 120,
): Promise<Buffer> {
  const bytes = await page.evaluate(
    async ({ w, h }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d ctx');
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#18181b');
      grad.addColorStop(0.5, '#71717a');
      grad.addColorStop(1, '#fafafa');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#15803d';
      ctx.fillRect(20, 20, 40, 40);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
      });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    { w: width, h: height },
  );
  return Buffer.from(bytes);
}

test.describe('Image Compress & Convert (/compress)', () => {
  test('compresses, converts to genuine WebP (including WebKit), resizes, and compares visually', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/compress', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Image Compress & Convert' }),
    ).toBeVisible();
    await expect(page.getByText('Stays on your device')).toBeVisible();

    const pngBuf = await makeSyntheticPngBuffer(page, 240, 160);
    await page.locator('input[type="file"]').setInputFiles({
      name: 'sample-card.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });

    // Wait for Stage 2 and initial optimization
    const initialDownload = page.getByRole('link', { name: /download sample-card\.png/i });
    await expect(initialDownload).toBeVisible({ timeout: 20_000 });

    // Visual compare controls active (Split & Hold)
    await expect(page.getByLabel('Before and after split position')).toBeVisible();
    await page.getByRole('button', { name: /hold \(space\)/i }).click();
    await expect(page.getByRole('button', { name: /hold to view original/i })).toBeVisible();
    await page.getByRole('button', { name: 'Split' }).click();

    // Convert to WebP via @jsquash/webp and verify genuine RIFF...WEBP bytes (even on WebKit!)
    await page.getByRole('radio', { name: 'WebP' }).click();
    const webpDownloadLink = page.getByRole('link', { name: /download sample-card\.webp/i });
    await expect(webpDownloadLink).toBeVisible({ timeout: 20_000 });

    const [webpDownload] = await Promise.all([
      page.waitForEvent('download'),
      webpDownloadLink.click(),
    ]);
    expect(webpDownload.suggestedFilename()).toBe('sample-card.webp');
    const webpBytes = await readDownloadBuffer(webpDownload);
    expect(webpBytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(webpBytes.subarray(8, 12).toString('ascii')).toBe('WEBP');

    // Convert to JPEG with aspect-locked resize
    await page.getByLabel('Max width').fill('120');
    await page.getByRole('radio', { name: 'JPEG' }).click();
    const jpegDownloadLink = page.getByRole('link', { name: /download sample-card\.jpg/i });
    await expect(jpegDownloadLink).toBeVisible({ timeout: 20_000 });

    const [jpegDownload] = await Promise.all([
      page.waitForEvent('download'),
      jpegDownloadLink.click(),
    ]);
    expect(jpegDownload.suggestedFilename()).toBe('sample-card.jpg');
    const jpegBytes = await readDownloadBuffer(jpegDownload);
    // Genuine JPEG SOI marker FF D8
    expect(jpegBytes[0]).toBe(0xff);
    expect(jpegBytes[1]).toBe(0xd8);

    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
