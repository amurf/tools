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

  test('renders WorkbenchHeader cleanly on mobile and desktop without clipping or overlap', async ({
    browser,
    baseURL,
  }) => {
    const mobileRoutes = [
      { route: '/resume', title: 'Resume / CV Builder', importLabel: 'Import .resume.json' },
      {
        route: '/invoice',
        title: 'Invoice & Receipt Generator',
        importLabel: 'Import .invoice.json',
      },
    ] as const;

    for (const viewport of [
      { width: 412, height: 915 },
      { width: 375, height: 667 },
    ]) {
      const ctx = await browser.newContext({ baseURL, viewport });
      const page = await ctx.newPage();

      for (const { route, title, importLabel } of mobileRoutes) {
        await page.goto(route, { waitUntil: 'networkidle' });

        const heading = page.getByRole('heading', { level: 1, name: title });
        const settingsBtn = page.getByRole('button', { name: 'Settings' });
        const importTrigger = page.getByText('Import');
        const viewSwitch = page.getByRole('radiogroup', { name: 'Workspace view' });

        await expect(heading).toBeVisible();
        await expect(settingsBtn).toBeVisible();
        await expect(page.getByLabel(importLabel, { exact: true })).toBeAttached();
        await expect(viewSwitch).toBeVisible();

        // No horizontal page overflow or clipped heading text
        const overflow = await page.evaluate(() => ({
          docScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        }));
        expect(overflow.docScrollWidth).toBeLessThanOrEqual(overflow.viewportWidth);

        const headingMetrics = await heading.evaluate((el) => {
          const headerRect = el.closest('header')?.getBoundingClientRect();
          return {
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            headerBox: headerRect
              ? {
                  x: headerRect.x,
                  y: headerRect.y,
                  width: headerRect.width,
                  height: headerRect.height,
                }
              : null,
          };
        });
        expect(headingMetrics.scrollWidth).toBeLessThanOrEqual(headingMetrics.clientWidth + 1);

        const { headerBox } = headingMetrics;
        const headingBox = await heading.boundingBox();
        const settingsBox = await settingsBtn.boundingBox();
        const importBox = await importTrigger.boundingBox();
        const switchBox = await viewSwitch.boundingBox();
        expect(headerBox).not.toBeNull();
        expect(headingBox).not.toBeNull();
        expect(settingsBox).not.toBeNull();
        expect(importBox).not.toBeNull();
        expect(switchBox).not.toBeNull();
        if (!headerBox || !headingBox || !settingsBox || !importBox || !switchBox) continue;

        // Row 1: heading sits cleanly to the left of Settings with zero collision
        expect(headingBox.x + headingBox.width).toBeLessThanOrEqual(settingsBox.x + 0.5);
        expect(settingsBox.x + settingsBox.width).toBeLessThanOrEqual(
          headerBox.x + headerBox.width + 1,
        );

        // Row 2: contextual actions sit below row 1, side-by-side without overlapping
        const row1Bottom = Math.max(
          headingBox.y + headingBox.height,
          settingsBox.y + settingsBox.height,
        );
        expect(importBox.y).toBeGreaterThanOrEqual(row1Bottom - 1);
        expect(switchBox.y).toBeGreaterThanOrEqual(row1Bottom - 1);
        expect(importBox.x + importBox.width).toBeLessThanOrEqual(switchBox.x + 0.5);
        expect(switchBox.x + switchBox.width).toBeLessThanOrEqual(
          headerBox.x + headerBox.width + 1,
        );

        // Mobile touch targets >= 44px
        expect(settingsBox.height).toBeGreaterThanOrEqual(44);
        expect(importBox.height).toBeGreaterThanOrEqual(44);
        expect(switchBox.height).toBeGreaterThanOrEqual(44);
      }

      await ctx.close();
    }

    // Desktop (>= md): single-row header with title, meta, actions, and shortcuts aligned
    const desktopCtx = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 800 },
    });
    const desktopPage = await desktopCtx.newPage();
    await desktopPage.goto('/resume', { waitUntil: 'networkidle' });

    const desktopHeading = desktopPage.getByRole('heading', {
      level: 1,
      name: 'Resume / CV Builder',
    });
    const desktopImport = desktopPage.getByText('Import');
    const shortcutsBtn = desktopPage.getByRole('button', {
      name: /toggle keyboard shortcuts/i,
    });

    await expect(desktopHeading).toBeVisible();
    await expect(desktopImport).toBeVisible();
    await expect(shortcutsBtn).toBeVisible();
    await expect(desktopPage.getByRole('button', { name: 'Settings' })).toBeHidden();

    const dHeadingBox = await desktopHeading.boundingBox();
    const dImportBox = await desktopImport.boundingBox();
    const dShortcutsBox = await shortcutsBtn.boundingBox();
    expect(dHeadingBox).not.toBeNull();
    expect(dImportBox).not.toBeNull();
    expect(dShortcutsBox).not.toBeNull();
    if (dHeadingBox && dImportBox && dShortcutsBox) {
      expect(dHeadingBox.x + dHeadingBox.width).toBeLessThan(dImportBox.x);
      expect(dImportBox.x + dImportBox.width).toBeLessThan(dShortcutsBox.x);
      expect(
        Math.abs(dHeadingBox.y + dHeadingBox.height / 2 - (dImportBox.y + dImportBox.height / 2)),
      ).toBeLessThanOrEqual(4);
    }

    await desktopCtx.close();
  });
});
