import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import { extractReadablePdfStrings } from './helpers/pdf.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

test.describe('Offline Invoice & Receipt PDF Generator (/invoice)', () => {
  test('builds an invoice with logo, exports clean vector PDF and .invoice.json, reloads and re-imports template, and resets cleanly', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/invoice');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Invoice & Receipt Generator' }),
    ).toBeVisible();
    await expect(page.getByText(/Stays on your device/i)).toBeVisible();

    // Switch to Tax Invoice mode
    await page.getByRole('radio', { name: 'Tax Invoice' }).click();

    // Upload a PNG logo (re-encoded through offscreen canvas to strip EXIF)
    const pngBytes = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 160;
      c.height = 64;
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('no canvas ctx');
      ctx.fillStyle = '#111114';
      ctx.fillRect(0, 0, 160, 64);
      const blob = await new Promise<Blob>((resolve, reject) => {
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
      });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });

    await page.getByLabel('Upload logo image').setInputFiles({
      name: 'brand-logo.png',
      mimeType: 'image/png',
      buffer: Buffer.from(pngBytes),
    });
    await expect(page.getByAltText('Uploaded sender logo')).toBeVisible();

    // Fill invoice metadata, sender, client, line item, tax, and payment details
    await page.getByLabel('Invoice #').fill('INV-2026-101');
    await page.getByLabel('Business / sender name').fill('Northbridge Studio');
    await page.getByLabel('EIN / Tax ID').fill('ABN 12 345 678 901');
    await page.getByLabel('Client name').fill('Pacific Retail Group');
    await page.getByLabel('Reference / PO number').fill('PO-7742');

    // Verify desktop 3-column workbench keeps key inputs roomy without cramping
    const taxIdBox = await page.getByLabel('EIN / Tax ID').boundingBox();
    const issueDateBox = await page.getByLabel('Issue date').boundingBox();
    expect(taxIdBox?.width ?? 0).toBeGreaterThanOrEqual(180);
    expect(issueDateBox?.width ?? 0).toBeGreaterThanOrEqual(180);

    await page.getByLabel('Description').fill('Frontend audit');
    await page.getByLabel('Qty').fill('2.5');
    await page.getByLabel('Unit price').fill('120.00');
    await page.getByLabel('Tax rate (%)').fill('10');
    await page.getByLabel('Payment details').fill('BSB 062-000 Acc 1234 5678');

    // Exact integer-cents total: 2.5 * $120.00 = $300.00 + 10% tax = $330.00
    await expect(page.getByText('$330.00').first()).toBeVisible();

    // Export vector PDF
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /download pdf/i }).click(),
    ]);
    expect(pdfDownload.suggestedFilename()).toBe('tax-invoice-INV-2026-101.pdf');

    const pdfBytes = await readDownloadBuffer(pdfDownload);
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const pdfReadable = extractReadablePdfStrings(pdfBytes);
    expect(pdfReadable).toContain('INV-2026-101');
    expect(pdfReadable).toContain('Northbridge Studio');
    expect(pdfReadable).toContain('$330.00');
    expect(pdfReadable).not.toContain('pdf-lib');
    expect(pdfReadable).not.toContain('/Metadata');

    // Export .invoice.json template
    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export \.invoice\.json/i }).click(),
    ]);
    expect(jsonDownload.suggestedFilename()).toBe('tax-invoice-INV-2026-101.invoice.json');
    const templateBuffer = await readDownloadBuffer(jsonDownload);
    const parsedTemplate: unknown = JSON.parse(templateBuffer.toString('utf8'));
    expect(parsedTemplate).toMatchObject({
      schemaVersion: 1,
      invoiceNumber: 'INV-2026-101',
    });

    // Reload clean (verifies statelessness — no persisted fields) and re-import template
    await page.reload();
    await expect(page.getByLabel('Business / sender name')).toHaveValue('');

    await page.getByLabel('Import .invoice.json', { exact: true }).setInputFiles({
      name: 'tax-invoice-INV-2026-101.invoice.json',
      mimeType: 'application/json',
      buffer: templateBuffer,
    });

    await expect(page.getByLabel('Business / sender name')).toHaveValue('Northbridge Studio');
    await expect(page.getByLabel('Client name')).toHaveValue('Pacific Retail Group');
    await expect(page.getByText('$330.00').first()).toBeVisible();

    // 1-Click Reset zeroes fields cleanly
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByLabel('Business / sender name')).toHaveValue('');
    await expect(page.getByLabel('Client name')).toHaveValue('');

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('generates a vector PDF invoice completely offline in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/invoice');
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload();

    // Warm up lazy @tools/engine-pdf chunk online once via quick export
    await page.getByLabel('Business / sender name').fill('Warmup Studio');
    const [warmupDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /download pdf/i }).click(),
    ]);
    await readDownloadBuffer(warmupDownload);
    await page.getByRole('button', { name: 'Reset' }).click();

    // Enter Airplane Mode (offline)
    await setOfflineMode(context, page, true);
    await expect(page.getByRole('status').first()).toContainText('Offline ready');

    await page.getByRole('radio', { name: 'Receipt' }).click();
    await expect(page.getByLabel('Due date')).toHaveCount(0);
    await expect(page.getByLabel('Payment terms')).toHaveCount(0);
    await page.getByLabel('Receipt #').fill('REC-OFFLINE-1');
    await page.getByLabel('Business / sender name').fill('Offline Tutor');
    await page.getByLabel('Client name').fill('Student Name');
    await page.getByLabel('Description').fill('Math tutoring');
    await page.getByLabel('Qty').fill('2');
    await page.getByLabel('Unit price').fill('45.50');

    await expect(page.getByText('$91.00').first()).toBeVisible();

    const [offlineDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /download pdf/i }).click(),
    ]);
    expect(offlineDownload.suggestedFilename()).toBe('receipt-REC-OFFLINE-1.pdf');
    const offlinePdf = await readDownloadBuffer(offlineDownload);
    expect(offlinePdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    await page.getByRole('button', { name: 'Reset' }).click();
    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
