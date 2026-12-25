import { Buffer } from 'node:buffer';
import { expect, test, type Page } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

async function makeSyntheticSubjectPng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 240;
    c.height = 240;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    // Clean uniform studio background
    ctx.fillStyle = '#f2f4f7';
    ctx.fillRect(0, 0, 240, 240);

    // High-contrast centered portrait/object silhouette (head + shoulders)
    ctx.fillStyle = '#1f2937';
    ctx.beginPath();
    ctx.arc(120, 82, 34, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#b91c1c';
    ctx.beginPath();
    ctx.ellipse(120, 178, 62, 56, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(58, 178, 124, 52);

    // Inner facial/jacket details so the salient object has rich edges
    ctx.fillStyle = '#fcd34d';
    ctx.beginPath();
    ctx.arc(120, 86, 24, 0, Math.PI * 2);
    ctx.fill();

    const blob = await new Promise<Blob>((resolve, reject) => {
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
    });
    c.width = 0;
    c.height = 0;
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(bytes);
}

async function inspectPngAlphaChannel(
  page: Page,
  pngBytes: Buffer,
): Promise<{
  readonly width: number;
  readonly height: number;
  readonly transparentPixels: number;
  readonly opaquePixels: number;
  readonly cornerAlpha: number;
  readonly subjectAlpha: number;
}> {
  return page.evaluate(async (rawArray) => {
    const blob = new Blob([new Uint8Array(rawArray)], { type: 'image/png' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    try {
      await new Promise<void>((resolve, reject) => {
        img.addEventListener('load', () => resolve(), { once: true });
        img.addEventListener('error', () => reject(new Error('Failed to decode exported PNG')), {
          once: true,
        });
        img.src = url;
      });
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      let transparentPixels = 0;
      let opaquePixels = 0;
      for (let i = 3; i < data.length; i += 4) {
        const a = data[i] ?? 0;
        if (a < 32) transparentPixels++;
        if (a > 220) opaquePixels++;
      }
      const cornerAlpha = data[3] ?? 0;
      // Sample inside the solid torso silhouette (x = width/2, y = 75% height)
      const sx = Math.floor(c.width / 2);
      const sy = Math.floor(c.height * 0.75);
      const subjectAlpha = data[(sy * c.width + sx) * 4 + 3] ?? 0;
      const width = c.width;
      const height = c.height;
      c.width = 0;
      c.height = 0;
      return { width, height, transparentPixels, opaquePixels, cornerAlpha, subjectAlpha };
    } finally {
      URL.revokeObjectURL(url);
    }
  }, Array.from(pngBytes));
}

test.describe('Offline Background Remover (/bg)', () => {
  test('cuts out a synthetic subject locally, exports transparent EXIF-free PNG and solid JPEG, and resets cleanly', async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    let modelFetchCount = 0;
    page.on('request', (req) => {
      if (req.url().endsWith('/assets/u2netp.onnx')) {
        modelFetchCount++;
      }
    });

    await page.goto('/bg', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1, name: 'Background Remover' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: /download model \(\d+\.\d{2} MB\)/i }),
    ).toBeVisible();
    expect(modelFetchCount).toBe(0);

    const subjectPng = await makeSyntheticSubjectPng(page);
    await page.getByLabel('Choose image', { exact: true }).setInputFiles({
      name: 'portrait.png',
      mimeType: 'image/png',
      buffer: subjectPng,
    });

    // Wait for local model fetch + ephemeral Worker segmentation
    const downloadPngBtn = page.getByRole('button', { name: /download png/i });
    await expect(downloadPngBtn).toBeEnabled({ timeout: 60_000 });

    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      downloadPngBtn.click(),
    ]);
    expect(pngDownload.suggestedFilename()).toBe('portrait-cutout.png');
    const pngBytes = await readDownloadBuffer(pngDownload);
    expect(Array.from(pngBytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const pngLatin1 = pngBytes.toString('latin1');
    expect(pngLatin1).not.toContain('Exif');
    expect(pngLatin1).not.toContain('eXIf');

    // Verify non-trivial alpha channel (transparent background + opaque subject center)
    const alphaStats = await inspectPngAlphaChannel(page, pngBytes);
    expect(alphaStats.width).toBe(240);
    expect(alphaStats.height).toBe(240);
    expect(alphaStats.transparentPixels).toBeGreaterThan(1000);
    expect(alphaStats.opaquePixels).toBeGreaterThan(1000);
    expect(alphaStats.cornerAlpha).toBeLessThan(32);
    expect(alphaStats.subjectAlpha).toBeGreaterThan(220);

    const fetchesAfterFirstCutout = modelFetchCount;
    expect(fetchesAfterFirstCutout).toBeGreaterThanOrEqual(1);

    // Keyboard shortcuts popover (`?` opens, `Esc` closes)
    await page.keyboard.type('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toHaveCount(0);

    // Single 4-choice Backdrop bar (Transparent | White | Dark | Custom) and Advanced disclosure
    const backdropGroup = page.getByRole('radiogroup', { name: 'Backdrop' });
    await expect(backdropGroup.getByRole('radio')).toHaveCount(4);
    await expect(page.getByRole('switch', { name: /auto-trim margin/i })).toHaveCount(0);
    await page.getByRole('button', { name: /advanced/i }).click();
    await expect(page.getByRole('switch', { name: /auto-trim margin/i })).toBeVisible();
    await expect(page.getByLabel('Trim padding')).toHaveCount(0);
    await expect(page.getByLabel('JPEG / WebP quality')).toHaveCount(0);

    // Switch backdrop to White + JPEG export without re-fetching the model
    await page.getByRole('radio', { name: 'White' }).click();
    await page.getByRole('radio', { name: 'JPEG' }).click();
    await expect(page.getByLabel('JPEG / WebP quality')).toBeVisible();
    const downloadJpegBtn = page.getByRole('button', { name: /download jpeg/i });
    await expect(downloadJpegBtn).toBeEnabled();

    const [jpegDownload] = await Promise.all([
      page.waitForEvent('download'),
      downloadJpegBtn.click(),
    ]);
    expect(jpegDownload.suggestedFilename()).toBe('portrait-cutout.jpg');
    const jpegBytes = await readDownloadBuffer(jpegDownload);
    expect(Array.from(jpegBytes.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
    expect(jpegBytes.toString('latin1')).not.toContain('Exif');
    expect(modelFetchCount).toBe(fetchesAfterFirstCutout);

    // 1-click Reset clears active workbench and returns to Stage 1
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop an image to remove its background')).toBeVisible();

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('shows calm uncached-offline recovery banner with Retry when opened offline before caching model', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/bg', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload({ waitUntil: 'networkidle' });

    await setOfflineMode(context, page, true);
    await page.reload({ waitUntil: 'load' });

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible({ timeout: 10_000 });
    await expect(alert).toContainText(/one-time download while online/i);
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record, {
      allowExpectedOfflineFetchErrors: true,
    });
  });

  test('warms /bg via /about Heavy Assets opt-in and runs full cutout offline in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/about', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload({ waitUntil: 'networkidle' });

    // Run default standard warm-up first: must NOT auto-download Heavy Assets
    await page.getByRole('button', { name: /download all tools for offline use/i }).click();
    await expect(
      page.getByText(/all \d+ standard tools, workers, and wasm modules are cached locally/i),
    ).toBeVisible({ timeout: 30_000 });

    // Optional Heavy Assets section must list Background Remover with exact MB readout
    await expect(page.getByText('Optional heavy offline tools')).toBeVisible();
    const bgWarmupBtn = page.getByRole('button', {
      name: /save background remover offline \(\d+\.\d{2} MB\)/i,
    });
    await expect(bgWarmupBtn).toBeVisible();
    await bgWarmupBtn.click();

    await expect(
      page.getByRole('status', { name: 'Background Remover offline ready' }),
    ).toBeVisible({
      timeout: 60_000,
    });

    const subjectPng = await makeSyntheticSubjectPng(page);

    // Switch to full Airplane Mode without ever visiting /bg online!
    await setOfflineMode(context, page, true);

    await page.goto('/bg', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: 'Background Remover' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('button', { name: /download model/i })).toHaveCount(0);

    await page.getByLabel('Choose image', { exact: true }).setInputFiles({
      name: 'airplane-portrait.png',
      mimeType: 'image/png',
      buffer: subjectPng,
    });

    const downloadPngBtn = page.getByRole('button', { name: /download png/i });
    await expect(downloadPngBtn).toBeEnabled({ timeout: 60_000 });

    const [offlineDownload] = await Promise.all([
      page.waitForEvent('download'),
      downloadPngBtn.click(),
    ]);
    expect(offlineDownload.suggestedFilename()).toBe('airplane-portrait-cutout.png');
    const offlinePng = await readDownloadBuffer(offlineDownload);
    expect(Array.from(offlinePng.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    const alphaStats = await inspectPngAlphaChannel(page, offlinePng);
    expect(alphaStats.transparentPixels).toBeGreaterThan(1000);
    expect(alphaStats.opaquePixels).toBeGreaterThan(1000);
    expect(alphaStats.cornerAlpha).toBeLessThan(32);
    expect(alphaStats.subjectAlpha).toBeGreaterThan(220);

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
