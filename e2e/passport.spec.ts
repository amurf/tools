import { Buffer } from 'node:buffer';
import { expect, test, type Page } from '@playwright/test';
import { injectMinimalExifIntoJpeg, readImageDimensions } from './helpers/image.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

async function makeSyntheticPortraitJpeg(page: Page, width = 900, height = 1100): Promise<Buffer> {
  const bytes = await page.evaluate(
    async ({ w, h }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No 2d context');
      // Plain light wall background
      ctx.fillStyle = '#f4f4f5';
      ctx.fillRect(0, 0, w, h);
      // Shoulders
      ctx.fillStyle = '#27272a';
      ctx.beginPath();
      ctx.ellipse(w / 2, h * 0.92, w * 0.38, h * 0.22, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      // Portrait oval
      ctx.fillStyle = '#d6b49c';
      ctx.beginPath();
      ctx.ellipse(w / 2, h * 0.44, w * 0.18, h * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('toBlob failed'))),
          'image/jpeg',
          0.92,
        );
      });
      canvas.width = 0;
      canvas.height = 0;
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    { w: width, h: height },
  );
  return injectMinimalExifIntoJpeg(Buffer.from(bytes));
}

test.describe('Passport & ID Photo Sheet Maker (/passport)', () => {
  test('frames a portrait, switches presets, exports zero-EXIF digital JPEG and 4x6 print sheet, and resets cleanly', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/passport', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Passport & ID Photo Sheet Maker' }),
    ).toBeVisible();

    const portrait = await makeSyntheticPortraitJpeg(page);
    expect(portrait.toString('latin1')).toContain('PrivacyOne');

    await page.getByLabel('Choose photo', { exact: true }).setInputFiles({
      name: 'portrait-wall.jpg',
      mimeType: 'image/jpeg',
      buffer: portrait,
    });

    // Stage 2: US 2x2 in default (600x600 px @ 300 DPI)
    await expect(page.getByText(/US 2×2 in · 600×600 px · 300 DPI/)).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole('img', { name: /passport photo framing canvas/i })).toBeVisible();

    // Keyboard shortcuts: `?` opens shortcuts dialog, `Esc` closes
    await page.keyboard.type('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toHaveCount(0);

    // Export single digital JPEG with US <= 240 KB portal target
    const [singleDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export JPEG \(<= 240 KB\)/i }).click(),
    ]);
    expect(singleDownload.suggestedFilename()).toBe('passport-us-passport-300dpi.jpg');
    const singleBytes = await readDownloadBuffer(singleDownload);
    expect(singleBytes[0]).toBe(0xff);
    expect(singleBytes[1]).toBe(0xd8);
    expect(singleBytes.byteLength).toBeLessThanOrEqual(240 * 1024);
    expect(singleBytes.toString('latin1')).not.toContain('Exif');
    expect(singleBytes.toString('latin1')).not.toContain('TestCam');
    expect(singleBytes.toString('latin1')).not.toContain('PrivacyOne');
    expect(await readImageDimensions(page, singleBytes, 'image/jpeg')).toEqual({
      width: 600,
      height: 600,
    });
    // Strict 1-click export: no redundant post-export download link in ActionExportBar
    await expect(page.getByRole('link', { name: /Download passport-/i })).toHaveCount(0);

    // Switch preset to UK / EU / Schengen (35x45 mm -> 413x531 px)
    const presetSelect = page.getByLabel('Country / document');
    await presetSelect.selectOption('eu-schengen');
    await expect(page.getByText(/UK\/EU 35×45 mm · 413×531 px · 300 DPI/)).toBeVisible();

    // Switch back to US 2x2 in and switch to Print Sheet mode (6x on 4x6 in)
    await presetSelect.selectOption('us-passport');
    await page.getByRole('radio', { name: 'Print Sheet' }).click();
    await expect(page.getByText(/6× photos on 4×6 in/)).toBeVisible();

    const [sheetJpegDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export 4×6 in Sheet \(\.jpg\)/i }).click(),
    ]);
    expect(sheetJpegDownload.suggestedFilename()).toBe('passport-us-passport-sheet-4x6-300dpi.jpg');
    const sheetJpegBytes = await readDownloadBuffer(sheetJpegDownload);
    expect(sheetJpegBytes[0]).toBe(0xff);
    expect(sheetJpegBytes[1]).toBe(0xd8);
    expect(sheetJpegBytes.toString('latin1')).not.toContain('PrivacyOne');
    expect(await readImageDimensions(page, sheetJpegBytes, 'image/jpeg')).toEqual({
      width: 1200,
      height: 1800,
    });

    // Switch sheet format to PDF and verify valid metadata-free PDF output
    await page.getByRole('radio', { name: 'PDF' }).click();
    const [sheetPdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export 4×6 in Sheet \(\.pdf\)/i }).click(),
    ]);
    expect(sheetPdfDownload.suggestedFilename()).toBe('passport-us-passport-sheet-4x6-300dpi.pdf');
    const sheetPdfBytes = await readDownloadBuffer(sheetPdfDownload);
    const sheetPdfLatin1 = sheetPdfBytes.toString('latin1');
    expect(sheetPdfLatin1.startsWith('%PDF-')).toBe(true);
    expect(sheetPdfLatin1).not.toContain('pdf-lib');
    expect(sheetPdfLatin1).not.toContain('/Metadata');
    expect(sheetPdfLatin1).not.toContain('PrivacyOne');

    // 1-Click Reset clears photo and returns to Stage 1
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop a portrait photo here')).toBeVisible();

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('works completely offline in Airplane Mode after Service Worker activation', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/passport', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Passport & ID Photo Sheet Maker' }),
    ).toBeVisible();

    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });

    // Reload once so the Service Worker cleanly controls /passport across Chromium & WebKit
    await page.reload({ waitUntil: 'networkidle' });

    const portrait = await makeSyntheticPortraitJpeg(page, 800, 1000);

    // Enter Airplane Mode (offline)
    await setOfflineMode(context, page, true);

    await page.getByLabel('Choose photo', { exact: true }).setInputFiles({
      name: 'offline-portrait.jpg',
      mimeType: 'image/jpeg',
      buffer: portrait,
    });

    await expect(page.getByText(/US 2×2 in · 600×600 px · 300 DPI/)).toBeVisible({
      timeout: 10_000,
    });

    // Export digital JPEG offline
    const [singleDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export JPEG \(<= 240 KB\)/i }).click(),
    ]);
    const singleBytes = await readDownloadBuffer(singleDownload);
    expect(singleBytes[0]).toBe(0xff);
    expect(singleBytes[1]).toBe(0xd8);
    expect(singleBytes.byteLength).toBeLessThanOrEqual(240 * 1024);
    expect(singleBytes.toString('latin1')).not.toContain('PrivacyOne');

    // Switch to Print Sheet mode and export 4x6 sheet JPEG offline
    await page.getByRole('radio', { name: 'Print Sheet' }).click();
    const [sheetDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export 4×6 in Sheet \(\.jpg\)/i }).click(),
    ]);
    const sheetBytes = await readDownloadBuffer(sheetDownload);
    expect(sheetBytes[0]).toBe(0xff);
    expect(sheetBytes[1]).toBe(0xd8);
    expect(sheetBytes.toString('latin1')).not.toContain('PrivacyOne');

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
