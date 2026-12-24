import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import { makeFixturePdf } from './helpers/pdf.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';
import { makeSyntheticMp4Fixture, probeBrowserWebCodecs } from './helpers/video.ts';

declare global {
  interface Window {
    suitePersistCalled?: boolean;
  }
}

test.describe('Full Offline Warm-Up & Airplane Mode Across All Routes (#13)', () => {
  test('warms all standard tools from /about (without storage.persist) and runs every route offline', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.addInitScript(() => {
      window.suitePersistCalled = false;
      if ('storage' in navigator && typeof navigator.storage.persist === 'function') {
        const orig = navigator.storage.persist.bind(navigator.storage);
        navigator.storage.persist = () => {
          window.suitePersistCalled = true;
          return orig();
        };
      }
    });

    await page.goto('/about', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload({ waitUntil: 'networkidle' });

    await expect(
      page.getByText(
        'On Safari, add to Home Screen so cached tools stay available offline beyond 7 days.',
      ),
    ).toBeVisible();

    const warmupBtn = page.getByRole('button', { name: /download all tools for offline use/i });
    await expect(warmupBtn).toBeVisible();
    await warmupBtn.click();

    await expect(
      page.getByText(/all \d+ (?:standard )?tools, workers, and wasm modules are cached locally/i),
    ).toBeVisible({ timeout: 30_000 });

    expect(await page.evaluate(() => window.suitePersistCalled)).toBe(false);

    const pngBytes = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 96;
      c.height = 64;
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('no ctx');
      ctx.fillStyle = '#18181b';
      ctx.fillRect(0, 0, 96, 64);
      const blob = await new Promise<Blob>((resolve, reject) => {
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
      });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    const pngBuf = Buffer.from(pngBytes);
    const pdfBuf = makeFixturePdf('Offline Warmup PDF');
    const videoProbe = await probeBrowserWebCodecs(page);
    const mp4Buf = videoProbe.supported ? await makeSyntheticMp4Fixture(page, videoProbe) : null;

    // Switch to full Airplane Mode (never visited /lock, /compress, /edit, or /pdf yet!)
    await setOfflineMode(context, page, true);

    // /about manual diagnostics opens cleanly offline (precached in SW)
    await page.getByRole('button', { name: /diagnostics & bug report/i }).click();
    await expect(page.getByRole('region', { name: /scrubbed diagnostics/i })).toBeVisible();

    // Verify `/` offline
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: 'Suite' })).toBeVisible();

    // Verify `/lock` offline (Argon2id WASM worker)
    await page.goto('/lock', { waitUntil: 'load' });
    await expect(page.getByLabel('Secret text')).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('Secret text').fill('Offline flight secret');
    await page.getByLabel('Passphrase', { exact: true }).fill('airplane-pass');
    await page.getByRole('button', { name: 'Lock secret' }).click();
    await expect(page.getByLabel('Encrypted secret output')).toContainText('/lock#', {
      timeout: 15_000,
    });

    // Verify `/compress` offline (WebP WASM encoder)
    await page.goto('/compress', { waitUntil: 'load' });
    await page.getByLabel('Choose images', { exact: true }).setInputFiles({
      name: 'offline-img.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });
    await expect(page.getByRole('link', { name: /download offline-img\.png/i })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole('radio', { name: 'WebP' }).click();
    await expect(page.getByRole('link', { name: /download offline-img\.webp/i })).toBeVisible({
      timeout: 20_000,
    });

    // Verify `/edit` offline (exifr + 1-click lossless binary metadata strip)
    await page.goto('/edit', { waitUntil: 'load' });
    await page.getByLabel('Choose image', { exact: true }).setInputFiles({
      name: 'offline-edit.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });
    const stripBtn = page.getByRole('button', { name: /strip metadata losslessly/i });
    await expect(stripBtn).toBeVisible({ timeout: 10_000 });
    const [editDownload] = await Promise.all([page.waitForEvent('download'), stripBtn.click()]);
    expect(editDownload.suggestedFilename()).toBe('offline-edit-clean.png');

    // Verify `/pdf` offline (pdfjs-dist thumbnail worker + 1-click @cantoo/pdf-lib export)
    await page.goto('/pdf', { waitUntil: 'load' });
    await page.getByLabel('Choose PDFs or images', { exact: true }).setInputFiles({
      name: 'offline-doc.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    await expect(page.getByRole('img', { name: /page 1 from offline-doc\.pdf/i })).toBeVisible({
      timeout: 20_000,
    });
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export pdf \(1\)/i }).click(),
    ]);
    const exportedPdf = await readDownloadBuffer(pdfDownload);
    expect(exportedPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Verify `/pdf-to-image` offline (pdfjs-dist renderer + PNG export)
    await page.goto('/pdf-to-image', { waitUntil: 'load' });
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'offline-pages.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    await expect(page.getByRole('img', { name: /thumbnail of page 1/i })).toBeVisible({
      timeout: 20_000,
    });
    const [imgDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export png/i }).click(),
    ]);
    expect(imgDownload.suggestedFilename()).toBe('offline-pages-page-01.png');
    const exportedPng = await readDownloadBuffer(imgDownload);
    expect(exportedPng.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    // Verify `/pdf-to-md` offline (pdfjs-dist text extraction + Markdown export)
    await page.goto('/pdf-to-md', { waitUntil: 'load' });
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'offline-md.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    await expect(page.getByRole('textbox', { name: 'Converted Markdown' })).toHaveValue(
      /Offline Warmup PDF/,
      { timeout: 20_000 },
    );

    // Verify `/invoice` offline (vector PDF export via @suite/engine-pdf)
    await page.goto('/invoice', { waitUntil: 'load' });
    await expect(page.getByLabel('Business / sender name')).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('Business / sender name').fill('Airplane Studio');
    await page.getByLabel('Line item unit price').fill('50.00');
    const [invoiceDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /download pdf/i }).click(),
    ]);
    const exportedInvoice = await readDownloadBuffer(invoiceDownload);
    expect(exportedInvoice.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Verify `/resume` offline (@suite/engine-pdf vector PDF export)
    await page.goto('/resume', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Load sample' }).click();
    const [resumeDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download PDF' }).click(),
    ]);
    expect((await readDownloadBuffer(resumeDownload)).subarray(0, 5).toString('ascii')).toBe(
      '%PDF-',
    );

    // Verify `/scan` offline (perspective dewarp worker + metadata-free PDF export)
    await page.goto('/scan', { waitUntil: 'load' });
    await page.getByLabel('Choose photos', { exact: true }).setInputFiles({
      name: 'offline-scan.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });
    const scanExportBtn = page.getByRole('button', { name: /export pdf \(1\)/i });
    await expect(scanExportBtn).toBeVisible({ timeout: 15_000 });
    const [scanDownload] = await Promise.all([
      page.waitForEvent('download'),
      scanExportBtn.click(),
    ]);
    expect((await readDownloadBuffer(scanDownload)).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Verify `/video` offline (WebCodecs + lazy mediabunny Worker MP4 export)
    await page.goto('/video', { waitUntil: 'load' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Video Trimmer & Compressor' }),
    ).toBeVisible({ timeout: 10_000 });
    if (mp4Buf) {
      await page.getByLabel('Choose video', { exact: true }).setInputFiles({
        name: 'offline-video.mp4',
        mimeType: 'video/mp4',
        buffer: mp4Buf,
      });
      const videoExportBtn = page.getByRole('button', { name: /export mp4/i });
      await expect(videoExportBtn).toBeVisible({ timeout: 15_000 });
      const [videoDownload] = await Promise.all([
        page.waitForEvent('download'),
        videoExportBtn.click(),
      ]);
      const exportedVideo = await readDownloadBuffer(videoDownload);
      expect(exportedVideo.subarray(4, 8).toString('ascii')).toBe('ftyp');
    }

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
