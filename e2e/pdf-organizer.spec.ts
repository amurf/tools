import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import { makeFixturePdf } from './helpers/pdf.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

async function makeTinyPng(page: Parameters<typeof attachPrivacyMonitors>[0]): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 80;
    canvas.height = 80;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d ctx');
    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, 80, 80);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
    });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(bytes);
}

test.describe('PDF Organizer & Redactor (/pdf)', () => {
  test('merges PDFs + PNG image, reorders/rotates/deletes pages, strips metadata, and splits to ZIP', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/pdf', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'PDF Organizer & Redactor' }),
    ).toBeVisible();

    const pdfA = makeFixturePdf('AlphaDoc', 2);
    const pdfB = makeFixturePdf('BetaDoc', 1);
    const pngImg = await makeTinyPng(page);

    await page.getByLabel('Choose PDFs or images', { exact: true }).setInputFiles([
      { name: 'alpha.pdf', mimeType: 'application/pdf', buffer: pdfA },
      { name: 'beta.pdf', mimeType: 'application/pdf', buffer: pdfB },
      { name: 'cover.png', mimeType: 'image/png', buffer: pngImg },
    ]);

    await expect(page.getByText(/4 pages/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('img', { name: /page 1 from alpha\.pdf/i })).toBeVisible({
      timeout: 20_000,
    });

    await page.getByRole('button', { name: 'Rotate page 1 90 degrees' }).click();
    await page.getByRole('button', { name: 'Move page 4 earlier' }).click();
    await page.getByRole('button', { name: 'Delete page 2' }).click();
    await expect(page.getByText(/3 pages/i)).toBeVisible();

    await page.getByRole('button', { name: /export pdf \(3\)/i }).click();
    const pdfDownloadLink = page.getByRole('link', { name: /download organized-document\.pdf/i });
    await expect(pdfDownloadLink).toBeVisible({ timeout: 15_000 });

    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      pdfDownloadLink.click(),
    ]);
    expect(pdfDownload.suggestedFilename()).toBe('organized-document.pdf');
    const pdfBytes = await readDownloadBuffer(pdfDownload);
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const pdfText = pdfBytes.toString('latin1');
    expect(pdfText).not.toContain('Secret Source Title');
    expect(pdfText).not.toContain('Private Author');

    await page.getByRole('button', { name: /split to zip/i }).click();
    const zipLink = page.getByRole('link', { name: /download split-pdfs\.zip/i });
    await expect(zipLink).toBeVisible({ timeout: 15_000 });
    const [zipDownload] = await Promise.all([page.waitForEvent('download'), zipLink.click()]);
    const zipBytes = await readDownloadBuffer(zipDownload);
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    const zipText = zipBytes.toString('latin1');
    expect(zipText).toContain('page-001.pdf');
    expect(zipText).toContain('page-002.pdf');
    expect(zipText).toContain('page-003.pdf');

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('draws redaction boxes in Redact mode (B), exports flattened PDF offline with zero leaked text', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/pdf', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });

    const sensitivePdf = makeFixturePdf('TOP-SECRET-SSN-99988', 1);
    await page.getByLabel('Choose PDFs or images', { exact: true }).setInputFiles({
      name: 'secret-doc.pdf',
      mimeType: 'application/pdf',
      buffer: sensitivePdf,
    });

    await expect(page.getByRole('img', { name: /page 1 from secret-doc\.pdf/i })).toBeVisible({
      timeout: 20_000,
    });

    await page.keyboard.press('b');
    const redactCanvas = page.getByRole('img', { name: /redaction canvas for page 1/i });
    await expect(redactCanvas).toBeVisible({ timeout: 20_000 });

    await setOfflineMode(context, page, true);

    const box = await redactCanvas.boundingBox();
    expect(box).not.toBeNull();
    if (!box) throw new Error('Expected redaction canvas box');
    await page.mouse.move(box.x + box.width * 0.05, box.y + box.height * 0.05);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.35);
    await page.mouse.up();

    await expect(page.getByText(/1 redaction box/i)).toBeVisible();

    await page.getByRole('button', { name: /export flattened pdf \(1\)/i }).click();
    const downloadLink = page.getByRole('link', { name: /download redacted-document\.pdf/i });
    await expect(downloadLink).toBeVisible({ timeout: 20_000 });

    const [download] = await Promise.all([page.waitForEvent('download'), downloadLink.click()]);
    expect(download.suggestedFilename()).toBe('redacted-document.pdf');
    const flattenedBytes = await readDownloadBuffer(download);
    expect(flattenedBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const raw = flattenedBytes.toString('latin1');
    expect(raw).not.toContain('TOP-SECRET-SSN-99988');
    expect(raw).not.toContain('Secret Source Title');
    expect(raw).not.toContain('Private Author');

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
