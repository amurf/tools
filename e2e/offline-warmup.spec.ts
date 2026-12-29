import { Buffer } from 'node:buffer';
import { expect, test, type Page } from '@playwright/test';
import { SUITE_NAME } from '../packages/core/src/index.ts';
import { makeFixturePdf } from './helpers/pdf.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

declare global {
  interface Window {
    suitePersistCalled?: boolean;
  }
}

async function makeSmallPngBuffer(page: Page): Promise<Buffer> {
  const pngBytes = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 48;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no ctx');
    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, 64, 48);
    const blob = await new Promise<Blob>((resolve, reject) => {
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
    });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(pngBytes);
}

test.describe('Full Offline Warm-Up & Airplane Mode Across Representative Routes (#13)', () => {
  test('warms all standard tools from /about (without storage.persist) and runs representative engines offline', async ({
    context,
    page,
    baseURL,
  }) => {
    test.setTimeout(90_000);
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

    const pngBuf = await makeSmallPngBuffer(page);
    const pdfBuf = makeFixturePdf('Offline Warmup PDF');

    // Switch to full Airplane Mode (never visited any tool routes yet!)
    // Individual tool E2E specs verify per-tool offline behavior; this suite verifies
    // the warm-up pipeline across Shell, WASM Worker (/lock, /compress), Engine-PDF (/pdf), and pure JS (/invoice).
    await setOfflineMode(context, page, true);

    // /about manual diagnostics opens cleanly offline (precached in SW)
    await page.getByRole('button', { name: /diagnostics & bug report/i }).click();
    await expect(page.getByRole('region', { name: /scrubbed diagnostics/i })).toBeVisible();

    // Verify `/` offline
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: SUITE_NAME })).toBeVisible();

    // Verify `/lock` offline (Argon2id WASM worker)
    await page.goto('/lock', { waitUntil: 'load' });
    await expect(page.getByLabel('Secret text')).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('Secret text').fill('Offline flight secret');
    await page.getByLabel('Passphrase', { exact: true }).fill('airplane-pass');
    await page.getByRole('button', { name: 'Lock secret' }).click();
    await expect(page.getByLabel('Encrypted secret output')).toContainText('/lock#', {
      timeout: 15_000,
    });

    // Verify `/compress` offline (@suite/engine-image WebP WASM encoder)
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
    const webpLink = page.getByRole('link', { name: /download offline-img\.webp/i });
    await expect(webpLink).toBeVisible({ timeout: 20_000 });
    const [webpDownload] = await Promise.all([page.waitForEvent('download'), webpLink.click()]);
    const webpBytes = await readDownloadBuffer(webpDownload);
    expect(webpBytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(webpBytes.subarray(8, 12).toString('ascii')).toBe('WEBP');

    // Verify `/pdf` offline (@suite/engine-pdf pdfjs-dist worker + @cantoo/pdf-lib export)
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

    // Verify `/invoice` offline (vector PDF export via @suite/engine-pdf)
    await page.goto('/invoice', { waitUntil: 'load' });
    await expect(page.getByLabel('Business / sender name')).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('Business / sender name').fill('Airplane Studio');
    await page.getByLabel('Unit price').fill('50.00');
    const [invoiceDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /download pdf/i }).click(),
    ]);
    const exportedInvoice = await readDownloadBuffer(invoiceDownload);
    expect(exportedInvoice.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('downloads individual tools from /about and Tool footer and runs them in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload({ waitUntil: 'networkidle' });

    // 1. Home index renders clean hairline cards with zero per-card offline download buttons
    await expect(page.getByRole('navigation', { name: 'Tools' }).getByRole('button')).toHaveCount(
      0,
    );

    // 2. Navigate to /about and pick individual standard tools (/lock and /invoice) without downloading all
    await page.getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await page.getByRole('button', { name: /choose individual tools/i }).click();

    const saveLockBtn = page.getByRole('button', { name: /save secret locker offline/i });
    await expect(saveLockBtn).toBeVisible();
    await saveLockBtn.click();
    await expect(page.getByRole('status', { name: /secret locker offline ready/i })).toBeVisible({
      timeout: 20_000,
    });

    // Confirm another tool was NOT cached by saving only Secret Locker
    await expect(
      page.getByRole('button', { name: /save pdf organizer & redactor offline/i }),
    ).toBeVisible();

    const saveInvoiceBtn = page.getByRole('button', {
      name: /save invoice & receipt generator offline/i,
    });
    await expect(saveInvoiceBtn).toBeVisible();
    await saveInvoiceBtn.click();
    await expect(
      page.getByRole('status', { name: /invoice & receipt generator offline ready/i }),
    ).toBeVisible({ timeout: 20_000 });

    // 3. Open /edit online and save it offline via the quiet Tool footer cue
    await page.goto('/edit', { waitUntil: 'networkidle' });
    const footerSaveBtn = page.getByRole('button', {
      name: /save image editor & redactor offline/i,
    });
    await expect(footerSaveBtn).toBeVisible();
    await footerSaveBtn.click();
    await expect(page.getByLabel(/image editor & redactor offline ready/i)).toBeVisible({
      timeout: 20_000,
    });

    const soloPngBuf = await makeSmallPngBuffer(page);

    // Switch to full Airplane Mode and verify all 3 individually saved tools execute end-to-end offline
    await setOfflineMode(context, page, true);

    // /lock works offline (never visited /lock while online!) and shows Offline ready in footer
    await page.goto('/lock', { waitUntil: 'load' });
    await expect(page.getByLabel('Secret text')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel(/secret locker offline ready/i)).toBeVisible();
    await page.getByLabel('Secret text').fill('Single-tool offline secret');
    await page.getByLabel('Passphrase', { exact: true }).fill('solo-pass');
    await page.getByRole('button', { name: 'Lock secret' }).click();
    await expect(page.getByLabel('Encrypted secret output')).toContainText('/lock#', {
      timeout: 15_000,
    });

    // /invoice exports a PDF offline (verifies lazy @suite/engine-pdf chunk was cached by /about picker)
    await page.goto('/invoice', { waitUntil: 'load' });
    await expect(page.getByLabel('Business / sender name')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel(/invoice & receipt generator offline ready/i)).toBeVisible();
    await page.getByLabel('Business / sender name').fill('Solo Offline Studio');
    const [soloInvoiceDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /download pdf/i }).click(),
    ]);
    expect((await readDownloadBuffer(soloInvoiceDl)).subarray(0, 5).toString('ascii')).toBe(
      '%PDF-',
    );

    // /edit strips a PNG offline after hard reload (verifies lazy exifr/engine chunks cached by Tool footer)
    await page.goto('/edit', { waitUntil: 'load' });
    await expect(page.getByLabel('Choose image', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel(/image editor & redactor offline ready/i)).toBeVisible();
    await page.getByLabel('Choose image', { exact: true }).setInputFiles({
      name: 'solo-edit.png',
      mimeType: 'image/png',
      buffer: soloPngBuf,
    });
    const soloStripBtn = page.getByRole('button', { name: /strip metadata losslessly/i });
    await expect(soloStripBtn).toBeVisible({ timeout: 10_000 });
    const [soloEditDl] = await Promise.all([page.waitForEvent('download'), soloStripBtn.click()]);
    expect(Array.from((await readDownloadBuffer(soloEditDl)).subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    // Home page loads cleanly offline with zero per-card offline controls
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: SUITE_NAME })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Tools' }).getByRole('button')).toHaveCount(
      0,
    );

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
