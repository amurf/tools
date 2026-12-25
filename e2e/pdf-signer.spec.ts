import { expect, test } from '@playwright/test';
import { makeFixturePdf } from './helpers/pdf.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

test.describe('Offline PDF Signer & Date Stamper (/sign)', () => {
  test('draws ink signature, types signature, places date stamp, exports selectively flattened signed PDF, and resets cleanly', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/sign', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'PDF Signer & Date Stamper' }),
    ).toBeVisible();
    await expect(
      page.getByText(/visual ink signature for everyday forms — not a cryptographic pki\/eidas/i),
    ).toBeHidden();

    const pdfBuf = makeFixturePdf('LEASE-CLAUSE-ALPHA', 2);
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'lease.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });

    const pageCanvas = page.getByRole('img', { name: /pdf page 1 signing canvas/i });
    await expect(pageCanvas).toBeVisible({ timeout: 20_000 });

    // Non-PKI disclosure lives inside the inspector and multi-page stepper is visible
    const inspector = page.getByRole('complementary', { name: /sign & export/i });
    await expect(
      inspector.getByText(
        /visual ink signature for everyday forms — not a cryptographic pki\/eidas/i,
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /next page/i })).toBeVisible();

    // Draw smooth ink signature on the drawing pad canvas
    const drawPad = page.getByRole('img', { name: 'Signature drawing pad' });
    await expect(drawPad).toBeVisible();
    const padBox = await drawPad.boundingBox();
    expect(padBox).not.toBeNull();
    if (!padBox) throw new Error('Expected signature drawing pad box');

    await page.mouse.move(padBox.x + padBox.width * 0.15, padBox.y + padBox.height * 0.65);
    await page.mouse.down();
    await page.mouse.move(padBox.x + padBox.width * 0.42, padBox.y + padBox.height * 0.3);
    await page.mouse.move(padBox.x + padBox.width * 0.78, padBox.y + padBox.height * 0.6);
    await page.mouse.up();

    await page.getByRole('button', { name: 'Place signature' }).click();
    await expect(page.getByText(/1 stamp\b/i)).toBeVisible();

    // Place today's date stamp
    await page.getByRole('radio', { name: 'Date' }).click();
    await page.getByRole('button', { name: 'Place date stamp' }).click();
    await expect(page.getByText(/2 stamps/i)).toBeVisible();

    // Undo / Redo check
    await page.getByRole('button', { name: /undo/i }).click();
    await expect(page.getByText(/1 stamp\b/i)).toBeVisible();
    await page.getByRole('button', { name: /redo/i }).click();
    await expect(page.getByText(/2 stamps/i)).toBeVisible();

    // Typed signature check
    await page.getByRole('radio', { name: 'Type' }).click();
    await page.getByLabel('Full name or initials').fill('Alex Rivera');
    await page.getByRole('button', { name: 'Place typed signature' }).click();
    await expect(page.getByText(/3 stamps/i)).toBeVisible();

    // Export selectively flattened signed PDF (default: signed pages flattened, unsigned pages stay vector)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export flattened pdf/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('lease-signed.pdf');
    await expect(page.getByText(/download last export/i)).toBeHidden();

    const signedBytes = await readDownloadBuffer(download);
    expect(signedBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const rawLatin1 = signedBytes.toString('latin1');
    expect(rawLatin1).not.toContain('Secret Source Title');
    expect(rawLatin1).not.toContain('Private Author');
    // Page 1 was signed -> rasterized (original text stream removed), Page 2 stayed vector
    expect(rawLatin1).not.toContain('LEASE-CLAUSE-ALPHA 1');
    expect(rawLatin1).toContain('LEASE-CLAUSE-ALPHA 2');

    // Reset returns cleanly to Stage 1
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop a PDF to sign')).toBeVisible();

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('signs and exports a flattened PDF completely offline in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/sign', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload({ waitUntil: 'networkidle' });

    // Warm up lazy @suite/engine-pdf and pdfjs worker online once
    const warmupPdf = makeFixturePdf('WARMUP-PDF', 1);
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'warmup.pdf',
      mimeType: 'application/pdf',
      buffer: warmupPdf,
    });
    await expect(page.getByRole('img', { name: /pdf page 1 signing canvas/i })).toBeVisible({
      timeout: 20_000,
    });
    // Single-page PDF hides page-stepper controls
    await expect(page.getByRole('button', { name: /next page/i })).toBeHidden();
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop a PDF to sign')).toBeVisible();

    // Switch to Airplane Mode (offline)
    await setOfflineMode(context, page, true);
    await expect(page.getByRole('status')).toContainText('Offline ready');

    const offlinePdf = makeFixturePdf('OFFLINE-NDA-SECRET', 1);
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'nda.pdf',
      mimeType: 'application/pdf',
      buffer: offlinePdf,
    });
    await expect(page.getByRole('img', { name: /pdf page 1 signing canvas/i })).toBeVisible({
      timeout: 20_000,
    });

    // Draw signature + place date stamp offline
    const drawPad = page.getByRole('img', { name: 'Signature drawing pad' });
    const padBox = await drawPad.boundingBox();
    expect(padBox).not.toBeNull();
    if (!padBox) throw new Error('Expected signature drawing pad box');

    await page.mouse.move(padBox.x + padBox.width * 0.2, padBox.y + padBox.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(padBox.x + padBox.width * 0.7, padBox.y + padBox.height * 0.4);
    await page.mouse.up();
    await page.getByRole('button', { name: 'Place signature' }).click();

    await page.getByRole('radio', { name: 'Date' }).click();
    await page.getByRole('button', { name: 'Place date stamp' }).click();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export flattened pdf/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('nda-signed.pdf');

    const outBytes = await readDownloadBuffer(download);
    expect(outBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const rawLatin1 = outBytes.toString('latin1');
    expect(rawLatin1).not.toContain('OFFLINE-NDA-SECRET');
    expect(rawLatin1).not.toContain('Secret Source Title');

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop a PDF to sign')).toBeVisible();

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
