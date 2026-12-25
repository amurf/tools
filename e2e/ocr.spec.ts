import { Buffer } from 'node:buffer';
import { expect, test, type Page } from '@playwright/test';
import { makeFixturePdf } from './helpers/pdf.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

async function makeSyntheticTextPng(page: Page, lines: readonly string[]): Promise<Buffer> {
  const bytes = await page.evaluate(async (textLines) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = Math.max(140, 80 + textLines.length * 64);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 40px Helvetica, Arial, sans-serif';
    ctx.textBaseline = 'top';
    textLines.forEach((line, index) => {
      ctx.fillText(line, 36, 36 + index * 60);
    });
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
    });
    canvas.width = 0;
    canvas.height = 0;
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, lines);
  return Buffer.from(bytes);
}

test.describe('Offline Image & Scanned PDF OCR (/ocr)', () => {
  test('extracts text from synthetic image with pre-download MB cue, paragraph unwrap, .txt download, and Reset', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    const heavyRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (url.includes('eng_fast.traineddata') || url.includes('tesseract-core-lstm')) {
        heavyRequests.push(url);
      }
    });

    await page.goto('/ocr', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1, name: 'Image & PDF OCR' })).toBeVisible();
    await expect(page.getByText(/English text \(v1\)/i)).toBeVisible();

    // Heavy Assets must NOT be fetched eagerly on route open before explicit user intent
    expect(heavyRequests).toEqual([]);

    const pngBuf = await makeSyntheticTextPng(page, ['RECEIPT 4021', 'TOTAL 142.50']);
    await page.getByLabel('Choose image or PDF', { exact: true }).setInputFiles({
      name: 'receipt.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });

    // Transparent pre-download MB readout via HeavyAssetCue
    const downloadBtn = page.getByRole('button', {
      name: /download ocr & extract \(\d+\.\d{2} mb\)/i,
    });
    await expect(downloadBtn).toBeVisible({ timeout: 10_000 });
    await downloadBtn.click();

    const textbox = page.getByRole('textbox', { name: 'Extracted text' });
    await expect(textbox).toHaveValue(/RECEIPT\s*4021/i, { timeout: 30_000 });
    await expect(textbox).toHaveValue(/TOTAL\s*142\.50/i);

    // Static Language | English (v1) inspector box removed; Re-run OCR exposed in main action bar
    await expect(page.getByText('English (v1)')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Re-run OCR' })).toBeVisible();

    // Toggle Unwrap paragraphs -> joins lines without losing text
    await page.getByRole('switch', { name: /unwrap paragraphs/i }).click();
    await expect(textbox).toHaveValue(/RECEIPT\s*4021\s+TOTAL\s*142\.50/i);

    // Download .txt artifact and verify contents
    const downloadLink = page.getByRole('link', { name: 'Download .txt' });
    await expect(downloadLink).toBeVisible();
    const [txtDownload] = await Promise.all([page.waitForEvent('download'), downloadLink.click()]);
    expect(txtDownload.suggestedFilename()).toBe('receipt-ocr.txt');
    const txtContent = (await readDownloadBuffer(txtDownload)).toString('utf8');
    expect(txtContent).toMatch(/RECEIPT\s*4021/i);
    expect(txtContent).toMatch(/TOTAL\s*142\.50/i);

    // 1-click Reset returns cleanly to Stage 1
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByLabel('Choose image or PDF', { exact: true })).toBeAttached();

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('warms /ocr via /about Heavy Asset opt-in, shows uncached offline recovery, and OCRs image + scanned PDF in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    // 1. Activate SW on /about and warm up Standard tools ONLY (verify /ocr stays opt-in Heavy)
    await page.goto('/about', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload({ waitUntil: 'networkidle' });

    await page.getByRole('button', { name: /download all tools for offline use/i }).click();
    await expect(
      page.getByText(/all \d+ standard tools, workers, and wasm modules are cached locally/i),
    ).toBeVisible({ timeout: 30_000 });

    await expect(page.getByText('Optional heavy offline tools')).toBeVisible();
    const heavyWarmupBtn = page.getByRole('button', {
      name: /save image & pdf ocr offline \(\d+\.\d{2} mb\)/i,
    });
    await expect(heavyWarmupBtn).toBeVisible();

    // 2. Visit /ocr online WITHOUT warming Heavy Assets, then go offline -> verify calm recovery banner
    await page.goto('/ocr', { waitUntil: 'networkidle' });
    const offlinePng = await makeSyntheticTextPng(page, ['OFFLINE OCR 2026']);

    await setOfflineMode(context, page, true);
    await page.getByLabel('Choose image or PDF', { exact: true }).setInputFiles({
      name: 'offline-uncached.png',
      mimeType: 'image/png',
      buffer: offlinePng,
    });
    await expect(page.getByRole('alert')).toContainText(/needs a one-time download while online/i, {
      timeout: 10_000,
    });
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();

    // 3. Reconnect, warm up /ocr Heavy Assets from /about
    await setOfflineMode(context, page, false);
    await page.goto('/about', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /download all tools for offline use/i }).click();
    await expect(page.getByText('Optional heavy offline tools')).toBeVisible({ timeout: 30_000 });

    await page
      .getByRole('button', { name: /save image & pdf ocr offline \(\d+\.\d{2} mb\)/i })
      .click();
    await expect(page.getByRole('status', { name: 'Image & PDF OCR offline ready' })).toBeVisible({
      timeout: 30_000,
    });

    // 4. Switch to full Airplane Mode and OCR both a synthetic PNG and a scanned PDF completely offline
    await setOfflineMode(context, page, true);
    await page.goto('/ocr', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: 'Image & PDF OCR' })).toBeVisible({
      timeout: 10_000,
    });

    await page.getByLabel('Choose image or PDF', { exact: true }).setInputFiles({
      name: 'airplane.png',
      mimeType: 'image/png',
      buffer: offlinePng,
    });
    const textbox = page.getByRole('textbox', { name: 'Extracted text' });
    await expect(textbox).toHaveValue(/OFFLINE\s*OCR\s*2026/i, { timeout: 30_000 });

    // Reset and test scanned PDF page OCR completely offline
    await page.getByRole('button', { name: 'Reset' }).click();
    const pdfBuf = makeFixturePdf('SCANNED PDF 9001');
    await page.getByLabel('Choose image or PDF', { exact: true }).setInputFiles({
      name: 'scanned-letter.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    await expect(page.getByRole('textbox', { name: 'Extracted text' })).toHaveValue(
      /SCANNED\s*PDF\s*9001/i,
      { timeout: 30_000 },
    );

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
