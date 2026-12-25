import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import { readImageDimensions } from './helpers/image.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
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
    await page.getByLabel('Choose images', { exact: true }).setInputFiles({
      name: 'sample-card.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });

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

    // Convert to JPEG with aspect-locked resize (tucked inside Advanced disclosure by default)
    await expect(page.getByLabel('Max width')).toHaveCount(0);
    await page.getByRole('button', { name: /advanced/i }).click();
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
    expect(jpegBytes[0]).toBe(0xff);
    expect(jpegBytes[1]).toBe(0xd8);
    expect(await readImageDimensions(page, jpegBytes, 'image/jpeg')).toEqual({
      width: 120,
      height: 80,
    });

    // Reset returns cleanly to Stage 1
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop images to optimize or convert')).toBeVisible();

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('exports multi-image batch as ZIP and falls back to native Canvas JPEG when WASM is uncached offline', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/compress', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });

    const pngA = await makeSyntheticPngBuffer(page, 180, 120);
    const pngB = await makeSyntheticPngBuffer(page, 140, 100);

    await page.getByLabel('Choose images', { exact: true }).setInputFiles([
      { name: 'alpha.png', mimeType: 'image/png', buffer: pngA },
      { name: 'beta.png', mimeType: 'image/png', buffer: pngB },
    ]);

    const zipButton = page.getByRole('button', { name: /download all \(2\) \(\.zip\)/i });
    await expect(zipButton).toBeVisible({ timeout: 25_000 });

    const [zipDownload] = await Promise.all([page.waitForEvent('download'), zipButton.click()]);
    expect(zipDownload.suggestedFilename()).toBe('compressed-images.zip');
    const zipBytes = await readDownloadBuffer(zipDownload);
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);
    const zipText = zipBytes.toString('latin1');
    expect(zipText).toContain('alpha.png');
    expect(zipText).toContain('beta.png');

    // Simulate offline with uncached WASM codecs: native Canvas JPEG fallback MUST still succeed,
    // while uncached WebP WASM clearly shows an offline-unavailable notice.
    await page.route('**/*.wasm', (route) => route.abort());
    await setOfflineMode(context, page, true);

    await page.evaluate(async () => {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        const cache = await caches.open(name);
        const keys = await cache.keys();
        for (const req of keys) {
          if (req.url.endsWith('.wasm')) {
            await cache.delete(req);
          }
        }
      }
    });

    await page.getByRole('radio', { name: 'JPEG' }).click();
    const offlineJpegLink = page.getByRole('link', { name: /download alpha\.jpg/i });
    await expect(offlineJpegLink).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/native browser jpeg\/png encoder while offline/i)).toBeVisible();
    const [offlineJpegDownload] = await Promise.all([
      page.waitForEvent('download'),
      offlineJpegLink.click(),
    ]);
    const offlineJpegBytes = await readDownloadBuffer(offlineJpegDownload);
    expect(offlineJpegBytes[0]).toBe(0xff);
    expect(offlineJpegBytes[1]).toBe(0xd8);

    await page.getByRole('radio', { name: 'WebP' }).click();
    await expect(page.getByText(/offline unavailable codecs: webp/i)).toBeVisible({
      timeout: 15_000,
    });

    await setOfflineMode(context, page, false);
    await page.unroute('**/*.wasm');
    await assertZeroStorageAndNoInlineScripts(page, record, {
      allowExpectedOfflineFetchErrors: true,
    });
  });
});
