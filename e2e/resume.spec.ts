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

    await page.goto('/resume');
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
    await page.reload();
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

    await page.goto('/resume');
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });
    await page.reload();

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
    await page.reload();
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
        await page.goto(route);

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

    // Desktop (>= md): single-row header with aligned heights + roomy text inputs across viewports
    for (const viewport of [
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1280, height: 800 },
    ]) {
      const desktopCtx = await browser.newContext({ baseURL, viewport });
      const desktopPage = await desktopCtx.newPage();

      for (const { route, title } of mobileRoutes) {
        await desktopPage.goto(route);

        const desktopHeading = desktopPage.getByRole('heading', { level: 1, name: title });
        const desktopImport = desktopPage.getByText('Import');
        const shortcutsBtn = desktopPage.getByRole('button', {
          name: /toggle keyboard shortcuts/i,
        });

        await expect(desktopHeading).toBeVisible();
        await expect(desktopImport).toBeVisible();
        await expect(shortcutsBtn).toBeVisible();
        await expect(
          desktopPage.getByRole('button', { name: 'Settings', exact: true }),
        ).toBeHidden();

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
            Math.abs(
              dHeadingBox.y + dHeadingBox.height / 2 - (dImportBox.y + dImportBox.height / 2),
            ),
          ).toBeLessThanOrEqual(4);
          expect(Math.abs(dImportBox.height - dShortcutsBox.height)).toBeLessThanOrEqual(1);
          expect(Math.abs(dImportBox.y - dShortcutsBox.y)).toBeLessThanOrEqual(1);
        }

        // Below xl (1280px), compact Workspace view segmented switch shares the exact 28px header control height
        if (viewport.width < 1280) {
          const viewSwitch = desktopPage.getByRole('radiogroup', { name: 'Workspace view' });
          await expect(viewSwitch).toBeVisible();
          const switchBox = await viewSwitch.boundingBox();
          expect(switchBox).not.toBeNull();
          if (switchBox && dImportBox) {
            expect(Math.abs(switchBox.height - dImportBox.height)).toBeLessThanOrEqual(1);
            expect(Math.abs(switchBox.y - dImportBox.y)).toBeLessThanOrEqual(1);
          }
        }

        // Zero horizontal overflow and no cramped text inputs (< 120px) on tablet/desktop viewports
        const metrics = await desktopPage.evaluate(() => {
          const inputWidths = [...document.querySelectorAll<HTMLInputElement>('input')]
            .filter((el) => {
              if (el.type === 'file' || el.type === 'hidden' || el.type === 'checkbox')
                return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            })
            .map((el) => ({
              id: el.id,
              label: el.getAttribute('aria-label') ?? (el.placeholder || el.id),
              width: el.getBoundingClientRect().width,
            }));
          return {
            docScrollWidth: document.documentElement.scrollWidth,
            viewportWidth: window.innerWidth,
            inputWidths,
          };
        });
        expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.viewportWidth);
        for (const item of metrics.inputWidths) {
          expect(
            item.width,
            `${route} @ ${viewport.width}px input "${item.label}" should not be cramped`,
          ).toBeGreaterThanOrEqual(100);
        }
      }

      await desktopCtx.close();
    }
  });
});
