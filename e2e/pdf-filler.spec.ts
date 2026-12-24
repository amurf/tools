import { Buffer } from 'node:buffer';
import { inflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { makeAcroFormFixturePdf } from './helpers/pdf.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

/**
 * Extracts readable Latin-1 text from both uncompressed PDF text and FlateDecode streams
 * so E2E tests can verify flattened AcroForm & flat annotation text without extra deps.
 */
function extractReadablePdfStrings(pdfBytes: Buffer): string {
  const parts: string[] = [pdfBytes.toString('latin1')];
  const streamToken = Buffer.from('stream');
  const endToken = Buffer.from('endstream');
  let cursor = 0;

  while (cursor < pdfBytes.length) {
    const startIdx = pdfBytes.indexOf(streamToken, cursor);
    if (startIdx < 0) break;
    let dataStart = startIdx + streamToken.length;
    if (pdfBytes[dataStart] === 0x0d && pdfBytes[dataStart + 1] === 0x0a) {
      dataStart += 2;
    } else if (pdfBytes[dataStart] === 0x0a) {
      dataStart += 1;
    }
    const endIdx = pdfBytes.indexOf(endToken, dataStart);
    if (endIdx < 0) break;
    const slice = pdfBytes.subarray(dataStart, endIdx);
    try {
      const inflated = inflateSync(slice).toString('latin1');
      parts.push(inflated);
      // Decode PDF hex text strings like `<4F4646...>` written by pdf-lib
      const decodedHex = inflated.replace(/<([0-9A-Fa-f]{4,})>/g, (_m, hex: string) =>
        hex.length % 2 === 0 ? Buffer.from(hex, 'hex').toString('latin1') : '',
      );
      parts.push(decodedHex);
    } catch {
      // Non-flate or partial stream; ignore
    }
    cursor = endIdx + endToken.length;
  }

  return parts.join('\n');
}

test.describe('Offline PDF Form Filler & Text Annotator (/fill)', () => {
  test('loads AcroForm PDF, edits fields + adds flat text annotation & signature, exports flattened PDF, and wipes cleanly', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/fill', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1, name: 'PDF Form Filler' })).toBeVisible();

    const pdfBuf = makeAcroFormFixturePdf();
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'w9-intake.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });

    const pageCanvas = page.getByRole('img', { name: /pdf page 1 form canvas/i });
    await expect(pageCanvas).toBeVisible({ timeout: 20_000 });

    // Edit detected AcroForm fields in the Inspector
    await page.getByLabel('full_name').fill('Jordan Rivera');
    await page.getByRole('switch', { name: 'agree_terms' }).click();
    await page.getByLabel('state_code').selectOption('NY');

    // Switch to Annotate tab, place a flat text box and a checkmark
    await page.getByRole('radio', { name: 'Annotate' }).click();
    await page.getByRole('button', { name: '+ Text box' }).click();
    await page.getByLabel('Annotation text').fill('FLAT-OVERLAY-OK');
    await page.getByRole('button', { name: /✓ check/i }).click();
    await expect(page.getByText(/2 stamps/i)).toBeVisible();

    // Switch to Sign tab and place a typed signature in one pass
    await page.getByRole('radio', { name: 'Sign', exact: true }).first().click();
    await page.getByRole('radio', { name: 'Type' }).click();
    await page.getByLabel('Full name or initials').fill('Jordan Rivera');
    await page.getByRole('button', { name: 'Place typed signature' }).click();
    await expect(page.getByText(/3 stamps/i)).toBeVisible();

    // Export flattened PDF (default)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export flattened pdf/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('w9-intake-filled.pdf');

    const filledBytes = await readDownloadBuffer(download);
    expect(filledBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const readable = extractReadablePdfStrings(filledBytes);
    expect(readable).toContain('Jordan Rivera');
    expect(readable).toContain('FLAT-OVERLAY-OK');
    expect(readable).not.toContain('Secret Source Title');
    expect(readable).not.toContain('Private Author');

    // Wipe clears everything and returns to Stage 1
    await page.getByRole('button', { name: 'Wipe' }).click();
    await expect(page.getByText('Drop a PDF form to fill')).toBeVisible();

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('fills AcroForm fields and exports a flattened PDF completely offline in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/fill', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload({ waitUntil: 'networkidle' });

    // Warm up lazy @suite/engine-pdf and pdfjs worker online once
    const warmupPdf = makeAcroFormFixturePdf();
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'warmup.pdf',
      mimeType: 'application/pdf',
      buffer: warmupPdf,
    });
    await expect(page.getByRole('img', { name: /pdf page 1 form canvas/i })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole('button', { name: 'Wipe' }).click();
    await expect(page.getByText('Drop a PDF form to fill')).toBeVisible();

    // Switch to Airplane Mode (offline)
    await setOfflineMode(context, page, true);
    await expect(page.getByRole('status')).toContainText('Offline · Ready');

    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'offline-form.pdf',
      mimeType: 'application/pdf',
      buffer: makeAcroFormFixturePdf(),
    });
    await expect(page.getByRole('img', { name: /pdf page 1 form canvas/i })).toBeVisible({
      timeout: 20_000,
    });

    await page.getByLabel('full_name').fill('Offline Taxpayer');
    await page.getByRole('radio', { name: 'Annotate' }).click();
    await page.getByRole('button', { name: '+ Text box' }).click();
    await page.getByLabel('Annotation text').fill('OFFLINE-NOTE');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export flattened pdf/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('offline-form-filled.pdf');

    const outBytes = await readDownloadBuffer(download);
    expect(outBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const readable = extractReadablePdfStrings(outBytes);
    expect(readable).toContain('Offline Taxpayer');
    expect(readable).toContain('OFFLINE-NOTE');
    expect(readable).not.toContain('Secret Source Title');

    await page.getByRole('button', { name: 'Wipe' }).click();
    await expect(page.getByText('Drop a PDF form to fill')).toBeVisible();

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
