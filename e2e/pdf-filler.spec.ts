import { expect, test } from '@playwright/test';
import { extractReadablePdfStrings, makeAcroFormFixturePdf } from './helpers/pdf.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

test.describe('Offline PDF Form Filler & Text Annotator (/fill)', () => {
  test('loads AcroForm PDF, edits fields + adds flat text annotation & signature via grouped toolbar, exports flattened PDF, and resets cleanly', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/fill', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1, name: 'PDF Form Filler' })).toBeVisible();
    await expect(page.getByText('PDF', { exact: true })).toBeVisible();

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

    // Place a flat text box via the grouped 4-mode toolbar (Text) + canvas click
    const modeGroup = page.getByRole('radiogroup', { name: 'Placement tool mode' });
    await modeGroup.getByRole('radio', { name: 'Text' }).click();
    const canvasBox = await pageCanvas.boundingBox();
    expect(canvasBox).not.toBeNull();
    if (!canvasBox) throw new Error('Expected PDF form canvas box');

    await page.mouse.click(
      canvasBox.x + canvasBox.width * 0.72,
      canvasBox.y + canvasBox.height * 0.28,
    );
    await page.getByLabel('Annotation text').fill('FLAT-OVERLAY-OK');

    // Place a checkmark via Mark mode (reveals ✓ / ✗ / • / Date sub-tools) + canvas click
    await modeGroup.getByRole('radio', { name: 'Mark' }).click();
    const markSubGroup = page.getByRole('group', { name: 'Mark type' });
    await expect(markSubGroup).toBeVisible();
    await markSubGroup.getByRole('button', { name: /✓/ }).click();
    await page.mouse.click(
      canvasBox.x + canvasBox.width * 0.72,
      canvasBox.y + canvasBox.height * 0.52,
    );
    await expect(page.getByText(/2 stamps/i)).toBeVisible();

    // Switch to Sign mode and place a typed signature with a distinct string from full_name
    await modeGroup.getByRole('radio', { name: 'Sign', exact: true }).click();
    await page.getByRole('radio', { name: 'Type' }).click();
    await page.getByLabel('Full name or initials').fill('J. Rivera Signed');
    await page.getByRole('button', { name: 'Place typed signature' }).click();
    await expect(page.getByText(/3 stamps/i)).toBeVisible();

    // Export flattened PDF (default)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export flattened pdf/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('w9-intake-filled.pdf');
    await expect(page.getByText(/download last export/i)).toBeHidden();

    const filledBytes = await readDownloadBuffer(download);
    expect(filledBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const readable = extractReadablePdfStrings(filledBytes);
    expect(readable).toContain('Jordan Rivera');
    expect(readable).toContain('NY');
    expect(readable).toContain('FLAT-OVERLAY-OK');
    expect(readable).toContain('/Subtype /Image');
    expect(readable).not.toContain('/Subtype /Widget');
    expect(readable).not.toContain('Secret Source Title');
    expect(readable).not.toContain('Private Author');

    // Reset clears everything and returns to Stage 1
    await page.getByRole('button', { name: 'Reset' }).click();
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
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop a PDF form to fill')).toBeVisible();

    // Switch to Airplane Mode (offline)
    await setOfflineMode(context, page, true);
    await expect(page.getByRole('status')).toContainText('Offline ready');

    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'offline-form.pdf',
      mimeType: 'application/pdf',
      buffer: makeAcroFormFixturePdf(),
    });
    const offlineCanvas = page.getByRole('img', { name: /pdf page 1 form canvas/i });
    await expect(offlineCanvas).toBeVisible({ timeout: 20_000 });

    await page.getByLabel('full_name').fill('Offline Taxpayer');
    const modeGroup = page.getByRole('radiogroup', { name: 'Placement tool mode' });
    await modeGroup.getByRole('radio', { name: 'Text' }).click();
    const offlineBox = await offlineCanvas.boundingBox();
    expect(offlineBox).not.toBeNull();
    if (!offlineBox) throw new Error('Expected offline PDF form canvas box');
    await page.mouse.click(
      offlineBox.x + offlineBox.width * 0.72,
      offlineBox.y + offlineBox.height * 0.35,
    );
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

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop a PDF form to fill')).toBeVisible();

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
