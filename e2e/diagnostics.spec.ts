import { expect, test } from '@playwright/test';
import { TOOLS_REPO_URL } from '../packages/core/src/index.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  requireBaseOrigin,
} from './helpers/privacy.ts';

declare global {
  interface Window {
    toolsLastCopied?: string;
  }
}

test.describe('Manual Scrubbed Diagnostics (/about)', () => {
  test('opens scrubbed diagnostics, copies debug info with toast, and exposes pre-filled GitHub report link', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.addInitScript(() => {
      let lastCopied = '';
      Object.defineProperty(window, 'toolsLastCopied', {
        configurable: true,
        get: () => lastCopied,
      });
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            lastCopied = text;
          },
        },
      });
    });

    await page.goto('/about', { waitUntil: 'networkidle' });

    await page.getByRole('button', { name: /diagnostics & bug report/i }).click();

    const region = page.getByRole('region', { name: /scrubbed diagnostics/i });
    await expect(region).toBeVisible();
    await expect(region).toContainText('- toolId: about');
    await expect(region).toContainText('- errorCode: MANUAL_REPORT');

    await page.getByRole('button', { name: /copy debug info/i }).click();
    await expect(page.getByRole('status')).toContainText('Scrubbed debug info copied.');

    const copied = await page.evaluate(() => window.toolsLastCopied ?? '');
    expect(copied).toContain('- toolsVersion:');
    expect(copied).toContain('- toolId: about');
    expect(copied).toContain('- fileMime: none');
    expect(copied).toContain('- fileSizeBucket: none');

    const reportLink = page.getByRole('link', { name: /report on github/i });
    const href = await reportLink.getAttribute('href');
    expect(href).toBeTruthy();
    expect(href).toContain(`${TOOLS_REPO_URL}/issues/new?`);
    const params = new URL(href ?? '').searchParams;
    expect(params.get('template')).toBe('bug_report.yml');
    const diagnostics = params.get('diagnostics') ?? '';
    expect(diagnostics).toContain('- toolId: about');
    expect(diagnostics).toContain('- errorCode: MANUAL_REPORT');

    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
