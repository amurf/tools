import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

declare global {
  interface Window {
    toolsCopiedMd?: string;
  }
}

function buildRawPdfFromPageStreams(pageStreams: readonly string[]): Buffer {
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  objects.push('<< /Type /Catalog /Pages 2 0 R >>'); // 1
  objects.push(''); // 2: /Pages placeholder
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // 3: /F1
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'); // 4: /F2
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>'); // 5: /F3
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>'); // 6: /F4

  const fontDict = '<< /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >>';

  for (const streamBody of pageStreams) {
    const contentObjNum = objects.length + 1;
    objects.push(
      `<< /Length ${Buffer.byteLength(streamBody, 'ascii')} >>\nstream\n${streamBody}\nendstream`,
    );
    const pageObjNum = objects.length + 1;
    pageObjNums.push(pageObjNum);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font ${fontDict} >> /Contents ${contentObjNum} 0 R >>`,
    );
  }

  objects[1] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageStreams.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${i + 1} 0 obj\n${objects[i] ?? ''}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

function makeMultiSectionPdf(): Buffer {
  const page1 = [
    // Running header & footer (should be stripped by default)
    'BT /F1 9 Tf 1 0 0 1 72 760 Tm (Quarterly Internal Report) Tj ET',
    'BT /F1 9 Tf 1 0 0 1 280 32 Tm (Page 1 of 2) Tj ET',
    // Headings
    'BT /F2 22 Tf 1 0 0 1 72 710 Tm (Product Spec) Tj ET',
    'BT /F2 15 Tf 1 0 0 1 72 672 Tm (Overview) Tj ET',
    // Soft-wrapped paragraph with hyphenation + inline bold & italic
    'BT /F1 11 Tf 1 0 0 1 72 642 Tm (Local extraction performs auto-) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 72 627 Tm (matic recovery ) Tj /F2 11 Tf 1 0 0 1 150 627 Tm (locally) Tj /F1 11 Tf 1 0 0 1 190 627 Tm ( and ) Tj /F3 11 Tf 1 0 0 1 218 627 Tm (privately) Tj /F1 11 Tf 1 0 0 1 266 627 Tm (.) Tj ET',
    // Bullet list
    'BT /F1 11 Tf 1 0 0 1 72 590 Tm (- Zero cloud uploads) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 72 574 Tm (- Zero browser storage) Tj ET',
    // Simple 2-column GFM table
    'BT /F2 11 Tf 1 0 0 1 72 530 Tm (Metric) Tj /F2 11 Tf 1 0 0 1 260 530 Tm (Budget) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 72 512 Tm (Shell) Tj /F1 11 Tf 1 0 0 1 260 512 Tm (45 KB) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 72 494 Tm (Tool) Tj /F1 11 Tf 1 0 0 1 260 494 Tm (200 KB) Tj ET',
  ].join('\n');

  const page2 = [
    'BT /F1 9 Tf 1 0 0 1 72 760 Tm (Quarterly Internal Report) Tj ET',
    'BT /F1 9 Tf 1 0 0 1 280 32 Tm (Page 2 of 2) Tj ET',
    'BT /F2 15 Tf 1 0 0 1 72 710 Tm (Technical Notes) Tj ET',
    'BT /F4 10 Tf 1 0 0 1 72 676 Tm (const localOnly = true;) Tj ET',
  ].join('\n');

  return buildRawPdfFromPageStreams([page1, page2]);
}

function makeScannedBlankPdf(): Buffer {
  return buildRawPdfFromPageStreams(['']);
}

test.describe('Offline PDF to Markdown Converter (/pdf-to-md)', () => {
  test('converts multi-section PDF to structured Markdown, previews safely, downloads .md, wipes, and detects scanned PDFs', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.addInitScript(() => {
      let lastCopied = '';
      Object.defineProperty(window, 'toolsCopiedMd', {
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

    await page.goto('/pdf-to-md', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1, name: 'PDF to Markdown' })).toBeVisible();

    const multiPdf = makeMultiSectionPdf();
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'spec-2026.pdf',
      mimeType: 'application/pdf',
      buffer: multiPdf,
    });

    const mdEditor = page.getByRole('textbox', { name: 'Converted Markdown' });
    await expect(mdEditor).toBeVisible({ timeout: 20_000 });
    await expect(mdEditor).toHaveValue(/# Product Spec/, { timeout: 20_000 });

    const initialMd = await mdEditor.inputValue();
    expect(initialMd).toContain('# Product Spec');
    expect(initialMd).toContain('## Overview');
    expect(initialMd).toContain('automatic recovery');
    expect(initialMd).toContain('**locally**');
    expect(initialMd).toContain('*privately*');
    expect(initialMd).toContain('- Zero cloud uploads');
    expect(initialMd).toContain('| Metric | Budget |');
    expect(initialMd).toContain('| Shell | 45 KB |');
    expect(initialMd).toContain('## Technical Notes');
    expect(initialMd).toContain('const localOnly = true;');
    expect(initialMd).not.toContain('Quarterly Internal Report');
    expect(initialMd).not.toContain('Page 1 of 2');

    // Switch to CSP-safe structured Preview tab and verify rendered elements
    await page.getByRole('radio', { name: 'Preview' }).click();
    const preview = page.getByRole('article', { name: 'Formatted Markdown preview' });
    await expect(preview).toBeVisible();
    await expect(preview.getByRole('heading', { name: 'Product Spec' })).toBeVisible();
    await expect(preview.getByRole('table')).toBeVisible();
    await page.getByRole('radio', { name: 'Markdown' }).click();

    // Test page range filter (1 only) then restore all
    const rangeInput = page.getByLabel('Page range');
    await rangeInput.fill('1');
    await expect(mdEditor).not.toHaveValue(/Technical Notes/);
    await rangeInput.fill('');
    await expect(mdEditor).toHaveValue(/Technical Notes/);

    // Toggle Page separators (---)
    await page.getByRole('switch', { name: /page separators/i }).click();
    await expect(mdEditor).toHaveValue(/\n---\n/);

    // Trigger Copy Markdown button and verify copied clipboard payload + UI confirmation
    await page.getByRole('button', { name: /copy markdown/i }).click();
    await expect(page.getByRole('button', { name: /copied ✓/i })).toBeVisible();
    const copiedMd = await page.evaluate(() => window.toolsCopiedMd ?? '');
    expect(copiedMd).toContain('# Product Spec');
    expect(copiedMd).toContain('| Metric | Budget |');

    // Download .md artifact and verify filename + contents
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: /download spec-2026\.md/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('spec-2026.md');
    const downloadedMd = (await readDownloadBuffer(download)).toString('utf8');
    expect(downloadedMd).toContain('# Product Spec');
    expect(downloadedMd).toContain('| Metric | Budget |');

    // 1-click Reset returns cleanly to Stage 1 dropzone
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByLabel('Choose PDF', { exact: true })).toBeVisible();
    await expect(mdEditor).toHaveCount(0);

    // Scanned / image-only PDF displays honest OCR note instead of emitting empty file
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'blank-scan.pdf',
      mimeType: 'application/pdf',
      buffer: makeScannedBlankPdf(),
    });
    await expect(page.getByText(/no selectable text detected in this pdf/i)).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(/ocr/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /choose another pdf/i })).toHaveCount(0);

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('converts PDFs and downloads .md completely offline in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.addInitScript(() => {
      let lastCopied = '';
      Object.defineProperty(window, 'toolsCopiedMd', {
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

    await page.goto('/pdf-to-md', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });
    await page.reload({ waitUntil: 'networkidle' });

    // Warm up lazy pdfjs-dist worker & engine chunks online via a first conversion
    const pdfBuf = makeMultiSectionPdf();
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'warmup.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    await expect(page.getByRole('textbox', { name: 'Converted Markdown' })).toHaveValue(
      /# Product Spec/,
      { timeout: 20_000 },
    );
    await page.getByRole('button', { name: 'Reset' }).click();

    // Switch to Airplane Mode (offline) and reload the route from Cache Storage
    await setOfflineMode(context, page, true);
    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: 'PDF to Markdown' })).toBeVisible({
      timeout: 15_000,
    });

    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'offline-spec.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });

    const mdEditor = page.getByRole('textbox', { name: 'Converted Markdown' });
    await expect(mdEditor).toHaveValue(/# Product Spec/, { timeout: 20_000 });
    await expect(mdEditor).toHaveValue(/const localOnly = true;/);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: /download offline-spec\.md/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('offline-spec.md');
    const bytes = await readDownloadBuffer(download);
    expect(bytes.toString('utf8')).toContain('# Product Spec');

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
