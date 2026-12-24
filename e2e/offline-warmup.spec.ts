import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
} from './helpers/privacy.ts';

function makeMinimalPdf(): Buffer {
  const content = 'BT /F1 16 Tf 24 340 Td (Offline Warmup PDF) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [5 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${i + 1} 0 obj\n${objects[i] ?? ''}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

declare global {
  interface Window {
    suitePersistCalled?: boolean;
  }
}

test.describe('Full Offline Warm-Up & Airplane Mode Across All 6 Routes (#13)', () => {
  test('warms all 4 tools from /about (without storage.persist) and runs every route offline', async ({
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

    // 1. Load /about, activate SW, and click "Download all tools for offline use"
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
      page.getByText(/all 4 tools, workers, and wasm modules are cached locally/i),
    ).toBeVisible({ timeout: 30_000 });

    // Confirm navigator.storage.persist() was NEVER called
    expect(await page.evaluate(() => window.suitePersistCalled)).toBe(false);

    // Prepare a synthetic PNG while online on /about before toggling Airplane Mode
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
    const pdfBuf = makeMinimalPdf();

    // 2. Switch to full Airplane Mode (never visited /lock, /compress, /edit, or /pdf yet!)
    await context.setOffline(true);
    await page.evaluate(() => {
      if (navigator.onLine) {
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      }
      window.dispatchEvent(new Event('offline'));
    });

    // 3. Verify `/` offline
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: 'Suite' })).toBeVisible();

    // 4. Verify `/lock` offline (Argon2id WASM worker)
    await page.goto('/lock', { waitUntil: 'load' });
    await expect(page.getByLabel('Secret text')).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('Secret text').fill('Offline flight secret');
    await page.getByLabel('Passphrase', { exact: true }).fill('airplane-pass');
    await page.getByRole('button', { name: 'Lock secret' }).click();
    await expect(page.locator('pre code').first()).toContainText('/lock#', { timeout: 15_000 });

    // 5. Verify `/compress` offline (WebP WASM encoder)
    await page.goto('/compress', { waitUntil: 'load' });
    await page.locator('input[type="file"]').first().setInputFiles({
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

    // 6. Verify `/edit` offline (exifr + lossless binary metadata strip)
    await page.goto('/edit', { waitUntil: 'load' });
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'offline-edit.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });
    await expect(page.getByRole('button', { name: /strip metadata losslessly/i })).toBeVisible({
      timeout: 10_000,
    });
    await page.getByRole('button', { name: /strip metadata losslessly/i }).click();
    await expect(page.getByRole('link', { name: /download offline-edit-clean\.png/i })).toBeVisible(
      { timeout: 10_000 },
    );

    // 7. Verify `/pdf` offline (pdfjs-dist thumbnail worker + @cantoo/pdf-lib export)
    await page.goto('/pdf', { waitUntil: 'load' });
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'offline-doc.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    await expect(page.getByRole('img', { name: /page 1 from offline-doc\.pdf/i })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole('button', { name: /export pdf \(1\)/i }).click();
    const pdfLink = page.getByRole('link', { name: /download organized-document\.pdf/i });
    await expect(pdfLink).toBeVisible({ timeout: 15_000 });
    const [pdfDownload] = await Promise.all([page.waitForEvent('download'), pdfLink.click()]);
    const exportedPdf = await readDownloadBuffer(pdfDownload);
    expect(exportedPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    await context.setOffline(false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
