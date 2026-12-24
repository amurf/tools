import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

function injectMinimalExifIntoJpeg(jpegBytes: Buffer): Buffer {
  const makeStr = Buffer.from('TestCam\0', 'ascii');
  const modelStr = Buffer.from('PrivacyOne\0', 'ascii');
  const makeOffset = 38;
  const modelOffset = makeOffset + makeStr.length;
  const tiff = Buffer.alloc(modelOffset + modelStr.length);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x010f, 10);
  tiff.writeUInt16LE(2, 12);
  tiff.writeUInt32LE(makeStr.length, 14);
  tiff.writeUInt32LE(makeOffset, 18);
  tiff.writeUInt16LE(0x0110, 22);
  tiff.writeUInt16LE(2, 24);
  tiff.writeUInt32LE(modelStr.length, 26);
  tiff.writeUInt32LE(modelOffset, 30);
  tiff.writeUInt32LE(0, 34);
  makeStr.copy(tiff, makeOffset);
  modelStr.copy(tiff, modelOffset);

  const exifHeader = Buffer.from('Exif\0\0', 'ascii');
  const app1Payload = Buffer.concat([exifHeader, tiff]);
  const app1 = Buffer.alloc(4 + app1Payload.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(app1Payload.length + 2, 2);
  app1Payload.copy(app1, 4);

  return Buffer.concat([jpegBytes.subarray(0, 2), app1, jpegBytes.subarray(2)]);
}

async function makeSyntheticDocumentPhoto(
  page: Parameters<typeof attachPrivacyMonitors>[0],
  variant: 'receipt' | 'letter',
): Promise<Buffer> {
  const bytes = await page.evaluate(async (kind) => {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 300;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d ctx');

    // Dark desk background
    ctx.fillStyle = '#27272a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Skewed paper trapezoid with subtle shadow gradient
    const grad = ctx.createLinearGradient(25, 0, 215, 0);
    grad.addColorStop(0, '#a1a1aa');
    grad.addColorStop(1, '#f4f4f5');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(45, 30);
    ctx.lineTo(195, 40);
    ctx.lineTo(215, 265);
    ctx.lineTo(25, 255);
    ctx.closePath();
    ctx.fill();

    // Synthetic dark text rows on paper
    ctx.fillStyle = '#18181b';
    const rowCount = kind === 'receipt' ? 6 : 4;
    for (let i = 0; i < rowCount; i += 1) {
      ctx.fillRect(65, 70 + i * 28, 110 - (i % 2) * 20, 8);
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('toBlob failed'))),
        'image/jpeg',
        0.9,
      );
    });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, variant);

  return injectMinimalExifIntoJpeg(Buffer.from(bytes));
}

test.describe('Document & Receipt Perspective Scanner (/scan)', () => {
  test('dewarps multi-page photos, adjusts corners & filters, and exports metadata-stripped PDF and EXIF-free JPEG', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/scan', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Document & Receipt Scanner' }),
    ).toBeVisible();

    // Verify mobile camera capture trigger exists without getUserMedia
    await expect(page.getByLabel('Scan with camera')).toHaveAttribute('capture', 'environment');

    const photo1 = await makeSyntheticDocumentPhoto(page, 'receipt');
    const photo2 = await makeSyntheticDocumentPhoto(page, 'letter');
    expect(photo1.toString('latin1')).toContain('PrivacyOne');

    await page.getByLabel('Choose photos', { exact: true }).setInputFiles([
      { name: 'receipt-01.jpg', mimeType: 'image/jpeg', buffer: photo1 },
      { name: 'letter-02.jpg', mimeType: 'image/jpeg', buffer: photo2 },
    ]);

    const cornerCanvas = page.getByRole('img', { name: /perspective corner editor for page 1/i });
    await expect(cornerCanvas).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/2 pages · Document B&W/i)).toBeVisible();

    // Drag top-left corner slightly to exercise pointer interaction + zoom loupe
    const box = await cornerCanvas.boundingBox();
    expect(box).not.toBeNull();
    if (!box) throw new Error('Expected corner canvas bounding box');
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.15);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.22, box.y + box.height * 0.17);
    await page.mouse.up();

    // Rotate active page with keyboard shortcut R and navigate pages with ArrowRight/ArrowLeft
    await page.keyboard.press('r');
    await page.keyboard.press('ArrowRight');
    await expect(
      page.getByRole('img', { name: /perspective corner editor for page 2/i }),
    ).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(cornerCanvas).toBeVisible();

    // Switch to live before/after Preview mode
    await page.getByRole('radio', { name: 'Preview' }).click();
    await expect(
      page.getByRole('img', { name: /before and after scan preview for page 1/i }),
    ).toBeVisible({ timeout: 15_000 });

    // Open shortcuts popover via `?` and dismiss with Escape
    await page.keyboard.type('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toHaveCount(0);

    // 1-click multi-page PDF export
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export pdf \(2\)/i }).click(),
    ]);
    expect(pdfDownload.suggestedFilename()).toBe('scanned-document.pdf');
    const pdfBytes = await readDownloadBuffer(pdfDownload);
    const pdfLatin1 = pdfBytes.toString('latin1');
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfLatin1).toContain('%%EOF');
    expect(pdfLatin1).not.toContain('PrivacyOne');
    expect(pdfLatin1).not.toContain('TestCam');
    expect(pdfLatin1).not.toContain('Exif');
    expect(pdfLatin1).not.toContain('/Info ');
    // Two embedded JPEG page streams (one per scanned page)
    expect(pdfLatin1.match(/\/DCTDecode/g)?.length).toBe(2);

    // Switch filter to Clean Grayscale, format to JPEG, remove page 2, and export clean single JPEG
    await page.getByRole('radio', { name: 'Clean Grayscale' }).click();
    await page.getByRole('radio', { name: 'JPEG' }).click();
    await page.getByRole('button', { name: 'Remove page 2' }).click();
    await expect(page.getByText(/1 page · Clean Grayscale/i)).toBeVisible();

    const [jpgDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export jpeg/i }).click(),
    ]);
    expect(jpgDownload.suggestedFilename()).toBe('scan-page-01.jpg');
    const jpgBytes = await readDownloadBuffer(jpgDownload);
    expect(jpgBytes[0]).toBe(0xff);
    expect(jpgBytes[1]).toBe(0xd8);
    expect(jpgBytes.toString('latin1')).not.toContain('Exif');
    expect(jpgBytes.toString('latin1')).not.toContain('PrivacyOne');

    // 1-click Reset returns to Stage 1
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop document or receipt photos')).toBeVisible();

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('runs end-to-end document dewarp and PDF export offline in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/scan', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload({ waitUntil: 'networkidle' });

    const photo = await makeSyntheticDocumentPhoto(page, 'receipt');

    // Warm up lazy worker & engine chunks once online via one export
    await page.getByLabel('Choose photos', { exact: true }).setInputFiles({
      name: 'warmup-receipt.jpg',
      mimeType: 'image/jpeg',
      buffer: photo,
    });
    await expect(page.getByRole('button', { name: /export pdf \(1\)/i })).toBeVisible({
      timeout: 15_000,
    });
    const [warmupDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export pdf \(1\)/i }).click(),
    ]);
    expect((await readDownloadBuffer(warmupDownload)).subarray(0, 5).toString('ascii')).toBe(
      '%PDF-',
    );

    // Switch to Airplane Mode (offline), hard-reload /scan, and export a fresh scanned PDF
    await setOfflineMode(context, page, true);
    await page.reload({ waitUntil: 'load' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Document & Receipt Scanner' }),
    ).toBeVisible({ timeout: 10_000 });

    await page.getByLabel('Choose photos', { exact: true }).setInputFiles({
      name: 'offline-receipt.jpg',
      mimeType: 'image/jpeg',
      buffer: photo,
    });
    await expect(page.getByRole('button', { name: /export pdf \(1\)/i })).toBeVisible({
      timeout: 15_000,
    });

    const [offlineDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export pdf \(1\)/i }).click(),
    ]);
    const offlinePdf = await readDownloadBuffer(offlineDownload);
    expect(offlinePdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
