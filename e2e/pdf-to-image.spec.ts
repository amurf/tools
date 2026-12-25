import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import { makeEncryptedFixturePdf, makeFixturePdf } from './helpers/pdf.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

test.describe('Offline PDF to Image Converter (/pdf-to-image)', () => {
  test('converts multi-page PDF to single PNG, Safari-safe WebP, preview, batch ZIP, and handles encrypted PDFs', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/pdf-to-image', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1, name: 'PDF to Image' })).toBeVisible();

    // Verify encrypted PDF shows calm inline explanation
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'locked.pdf',
      mimeType: 'application/pdf',
      buffer: makeEncryptedFixturePdf(),
    });
    await expect(page.getByRole('alert')).toContainText(/password-protected/i, { timeout: 15_000 });

    // Load a 3-page synthetic PDF
    const multiPdf = makeFixturePdf('Boarding Pass Page', 3);
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'statement.pdf',
      mimeType: 'application/pdf',
      buffer: multiPdf,
    });

    await expect(page.getByRole('img', { name: 'Thumbnail of page 1' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole('img', { name: 'Thumbnail of page 3' })).toBeVisible({
      timeout: 20_000,
    });

    // Open single-page zoomable preview for page 2
    await page.getByRole('button', { name: 'Preview page 2' }).click();
    await expect(page.getByRole('img', { name: 'Preview of page 2' })).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole('radio', { name: 'Pages' }).click();

    // Expand Advanced disclosure, select only page 2 via range input, and export single PNG
    const advancedBtn = page.getByRole('button', { name: /advanced/i });
    await expect(advancedBtn).toHaveAttribute('aria-expanded', 'false');
    await advancedBtn.click();
    const rangeInput = page.getByLabel('Page range', { exact: true });
    await rangeInput.fill('2');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();

    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export png/i }).click(),
    ]);
    await expect(page.getByRole('link', { name: /download last export/i })).toHaveCount(0);
    expect(pngDownload.suggestedFilename()).toBe('statement-page-02.png');
    const pngBytes = await readDownloadBuffer(pngDownload);
    expect(pngBytes.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    const pngLatin1 = pngBytes.toString('latin1');
    expect(pngLatin1).not.toContain('Secret Source Title');
    expect(pngLatin1).not.toContain('eXIf');

    // Switch to WebP (routed through @jsquash/webp, Safari-safe) and verify RIFF....WEBP header
    await page.getByRole('radio', { name: 'WebP' }).click();
    const [webpDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export webp/i }).click(),
    ]);
    expect(webpDownload.suggestedFilename()).toBe('statement-page-02.webp');
    const webpBytes = await readDownloadBuffer(webpDownload);
    expect(webpBytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(webpBytes.subarray(8, 12).toString('ascii')).toBe('WEBP');

    // Select all pages, switch back to PNG at 200 DPI, and export deterministic zero-padded ZIP
    await page.getByRole('radio', { name: 'PNG' }).click();
    await page.getByRole('radio', { name: '200 DPI' }).click();
    await page.getByRole('button', { name: 'Select all' }).click();

    const [zipDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export zip \(3 pages\)/i }).click(),
    ]);
    expect(zipDownload.suggestedFilename()).toBe('statement-pages.zip');
    const zipBytes = await readDownloadBuffer(zipDownload);
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    const zipText = zipBytes.toString('latin1');
    expect(zipText).toContain('statement-page-01.png');
    expect(zipText).toContain('statement-page-02.png');
    expect(zipText).toContain('statement-page-03.png');

    // 1-click Reset returns cleanly to Stage 1
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByLabel('Choose PDF', { exact: true })).toBeVisible();

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('converts multi-page PDF to batch ZIP in Airplane Mode offline', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    // Warm up route & pdfjs-dist / client-zip chunks online first
    await page.goto('/pdf-to-image', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });
    await page.reload({ waitUntil: 'networkidle' });

    const warmupPdf = makeFixturePdf('Warmup Page', 2);
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'warmup.pdf',
      mimeType: 'application/pdf',
      buffer: warmupPdf,
    });
    await expect(page.getByRole('img', { name: 'Thumbnail of page 2' })).toBeVisible({
      timeout: 20_000,
    });
    const [warmupZip] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export zip \(2 pages\)/i }).click(),
    ]);
    expect(warmupZip.suggestedFilename()).toBe('warmup-pages.zip');
    await page.getByRole('button', { name: 'Reset' }).click();

    // Switch to Airplane Mode (offline)
    await setOfflineMode(context, page, true);

    const offlinePdf = makeFixturePdf('Offline Receipt', 2);
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'receipt.pdf',
      mimeType: 'application/pdf',
      buffer: offlinePdf,
    });
    await expect(page.getByRole('img', { name: 'Thumbnail of page 1' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole('img', { name: 'Thumbnail of page 2' })).toBeVisible({
      timeout: 20_000,
    });

    const [offlineZip] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export zip \(2 pages\)/i }).click(),
    ]);
    expect(offlineZip.suggestedFilename()).toBe('receipt-pages.zip');
    const offlineZipBytes = await readDownloadBuffer(offlineZip);
    expect(offlineZipBytes[0]).toBe(0x50);
    expect(offlineZipBytes[1]).toBe(0x4b);
    const zipText = offlineZipBytes.toString('latin1');
    expect(zipText).toContain('receipt-page-01.png');
    expect(zipText).toContain('receipt-page-02.png');

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
