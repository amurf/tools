import { expect, test } from '@playwright/test';
import { extractReadablePdfStrings } from './helpers/pdf.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

test.describe('Offline ATS-Clean Resume / CV PDF Builder (/resume)', () => {
  test('edits fields, exports valid ATS-clean PDF + .resume.json, reloads statelessly, re-imports .resume.json, and resets cleanly', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/resume', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Resume / CV Builder' }),
    ).toBeVisible();
    await expect(page.getByText(/Stays on your device/i)).toBeVisible();

    // Load sample in 1 click and verify live preview
    await page.getByRole('button', { name: 'Load sample' }).click();
    const fullNameInput = page.getByLabel('Full name', { exact: true });
    await expect(fullNameInput).toHaveValue('Jordan Ellis');

    const preview = page.getByRole('region', { name: 'Live resume preview' });
    await expect(preview.getByText('Jordan Ellis')).toBeVisible();
    await expect(preview.getByText('Cascadia Cloud Systems')).toBeVisible();

    // Edit fields with curly quotes & em-dash and change template + page size
    await fullNameInput.fill('Devon Alvarez');
    await page
      .getByLabel('Summary text', { exact: true })
      .fill('Built “local-first” systems — zero cloud dependencies.');
    await page.getByRole('radio', { name: 'Minimal' }).click();
    await page.getByRole('radio', { name: 'A4' }).click();
    await expect(preview.getByText('Devon Alvarez')).toBeVisible();

    // Download ATS-clean vector PDF
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download PDF' }).click(),
    ]);
    expect(pdfDownload.suggestedFilename()).toBe('devon-alvarez-resume.pdf');
    const pdfBuffer = await readDownloadBuffer(pdfDownload);
    expect(pdfBuffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuffer.byteLength).toBeGreaterThan(1000);
    const pdfReadable = extractReadablePdfStrings(pdfBuffer);
    expect(pdfReadable).toContain('Devon Alvarez');
    expect(pdfReadable).not.toContain('pdf-lib');
    expect(pdfReadable).not.toContain('/Metadata');

    // Export portable .resume.json
    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export .resume.json' }).click(),
    ]);
    expect(jsonDownload.suggestedFilename()).toBe('devon-alvarez-resume.resume.json');
    const jsonBuffer = await readDownloadBuffer(jsonDownload);
    const parsed: unknown = JSON.parse(jsonBuffer.toString('utf8'));
    expect(parsed).toMatchObject({
      schemaVersion: 1,
      basics: {
        name: 'Devon Alvarez',
        summary: 'Built “local-first” systems — zero cloud dependencies.',
      },
      meta: {
        toolsResume: {
          template: 'minimal',
          pageSize: 'a4',
        },
      },
    });

    // Reload page -> confirms 100% Stateless Tool (zero browser storage persistence)
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByLabel('Full name', { exact: true })).toHaveValue('');

    // Re-import exported .resume.json -> restores all fields and layout settings
    await page.getByLabel('Import .resume.json', { exact: true }).setInputFiles({
      name: 'devon-alvarez-resume.resume.json',
      mimeType: 'application/json',
      buffer: jsonBuffer,
    });
    await expect(page.getByLabel('Full name', { exact: true })).toHaveValue('Devon Alvarez');
    await expect(page.getByRole('region', { name: 'Live resume preview' })).toContainText(
      'Devon Alvarez',
    );
    await expect(page.getByText(/Minimal · A4/i)).toBeVisible();

    // 1-click Reset clears all personal fields and preview
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByLabel('Full name', { exact: true })).toHaveValue('');
    await expect(
      page.getByRole('region', { name: 'Live resume preview' }).getByText('Devon Alvarez'),
    ).toHaveCount(0);

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('builds and exports PDF + .resume.json completely offline in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/resume', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });
    await page.reload({ waitUntil: 'networkidle' });

    // Warm up lazy @tools/engine-pdf chunk online via an initial export
    await page.getByRole('button', { name: 'Load sample' }).click();
    const [warmupPdf] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download PDF' }).click(),
    ]);
    expect((await readDownloadBuffer(warmupPdf)).subarray(0, 5).toString('ascii')).toBe('%PDF-');
    await page.getByRole('button', { name: 'Reset' }).click();

    // Switch to Airplane Mode and hard-reload /resume from Cache Storage
    await setOfflineMode(context, page, true);
    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: 'Resume / CV Builder' })).toBeVisible({
      timeout: 15_000,
    });

    await page.getByRole('button', { name: 'Load sample' }).click();
    await page.getByLabel('Full name', { exact: true }).fill('Offline Candidate');

    const [offlinePdf] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download PDF' }).click(),
    ]);
    expect(offlinePdf.suggestedFilename()).toBe('offline-candidate-resume.pdf');
    expect((await readDownloadBuffer(offlinePdf)).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const [offlineJson] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export .resume.json' }).click(),
    ]);
    expect(offlineJson.suggestedFilename()).toBe('offline-candidate-resume.resume.json');
    expect((await readDownloadBuffer(offlineJson)).toString('utf8')).toContain('Offline Candidate');

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
