import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import { injectMinimalExifIntoJpeg, readImageDimensions } from './helpers/image.ts';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

async function makeSyntheticJpeg(
  page: Parameters<typeof attachPrivacyMonitors>[0],
  width: number,
  height: number,
  color: string,
  withExif: boolean,
): Promise<Buffer> {
  const bytes = await page.evaluate(
    async ({ w, h, fill }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d ctx');
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#fafafa';
      ctx.fillRect(16, 16, Math.max(10, w - 32), 24);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('toBlob failed'))),
          'image/jpeg',
          0.9,
        );
      });
      canvas.width = 0;
      canvas.height = 0;
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    { w: width, h: height, fill: color },
  );
  const buf = Buffer.from(bytes);
  return withExif
    ? injectMinimalExifIntoJpeg(buf, { make: 'StitchCam', model: 'SecretDevice' })
    : buf;
}

test.describe('Screenshot Stitcher & ID Sheet (/stitch)', () => {
  test('loads 2 images, switches between Vertical Stitch and ID Card Sheet, exports EXIF-free PNG & metadata-free PDF, and resets cleanly', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/stitch');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Screenshot Stitcher & ID Sheet' }),
    ).toBeVisible();

    const img1 = await makeSyntheticJpeg(page, 240, 160, '#27272a', true);
    const img2 = await makeSyntheticJpeg(page, 240, 160, '#3f3f46', true);
    expect(img1.toString('latin1')).toContain('SecretDevice');

    await page.getByLabel('Choose images', { exact: true }).setInputFiles([
      { name: 'id-front.jpg', mimeType: 'image/jpeg', buffer: img1 },
      { name: 'id-back.jpg', mimeType: 'image/jpeg', buffer: img2 },
    ]);

    await expect(page.getByRole('img', { name: /stitched preview canvas/i })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText(/240×320 px/)).toBeVisible();

    await page.getByRole('button', { name: 'Rotate id-front.jpg 90 degrees' }).click();
    await expect(page.getByText(/240×520 px/)).toBeVisible();
    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: 'Rotate id-front.jpg 90 degrees' }).click();
    }
    await expect(page.getByText(/240×320 px/)).toBeVisible();

    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export PNG' }).click(),
    ]);
    expect(pngDownload.suggestedFilename()).toBe('stitched-vertical.png');
    const pngBytes = await readDownloadBuffer(pngDownload);
    expect(Array.from(pngBytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(await readImageDimensions(page, pngBytes, 'image/png')).toEqual({
      width: 240,
      height: 320,
    });
    expect(pngBytes.toString('latin1')).not.toContain('SecretDevice');

    await page.getByRole('radio', { name: 'ID Sheet' }).click();
    await expect(page.getByText(/2480×3508 px/)).toBeVisible();

    await page.getByRole('radio', { name: 'PDF' }).click();
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export PDF' }).click(),
    ]);
    expect(pdfDownload.suggestedFilename()).toBe('id-card-sheet.pdf');
    const pdfBytes = await readDownloadBuffer(pdfDownload);
    const pdfText = pdfBytes.toString('latin1');
    expect(pdfText.startsWith('%PDF-')).toBe(true);
    expect(pdfText).not.toContain('/Metadata');
    expect(pdfText).not.toContain('/Producer');
    expect(pdfText).not.toContain('/Creator');
    expect(pdfText).not.toContain('SecretDevice');

    await page.keyboard.type('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toHaveCount(0);

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByLabel('Choose images', { exact: true })).toBeVisible();
    await expect(page.getByRole('img', { name: /stitched preview canvas/i })).toHaveCount(0);

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('works completely offline in Airplane Mode after warm-up (PNG & PDF export)', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/about');
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });
    await page.reload();

    await page.getByRole('button', { name: /Download all tools for offline use/i }).click();
    await expect(
      page.getByText(/all (?:standard )?tools are saved locally for offline use/i),
    ).toBeVisible({ timeout: 30_000 });

    const imgA = await makeSyntheticJpeg(page, 200, 140, '#18181b', true);
    const imgB = await makeSyntheticJpeg(page, 200, 140, '#52525b', true);

    await setOfflineMode(context, page, true);

    await page.goto('/stitch');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Screenshot Stitcher & ID Sheet' }),
    ).toBeVisible();

    await page.getByLabel('Choose images', { exact: true }).setInputFiles([
      { name: 'offline-1.jpg', mimeType: 'image/jpeg', buffer: imgA },
      { name: 'offline-2.jpg', mimeType: 'image/jpeg', buffer: imgB },
    ]);

    await expect(page.getByRole('img', { name: /stitched preview canvas/i })).toBeVisible({
      timeout: 10_000,
    });

    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export PNG' }).click(),
    ]);
    const pngBytes = await readDownloadBuffer(pngDownload);
    expect(Array.from(pngBytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    await page.getByRole('radio', { name: 'ID Sheet' }).click();
    await page.getByRole('radio', { name: 'PDF' }).click();
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export PDF' }).click(),
    ]);
    const pdfBytes = await readDownloadBuffer(pdfDownload);
    expect(pdfBytes.toString('latin1').startsWith('%PDF-')).toBe(true);

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByLabel('Choose images', { exact: true })).toBeVisible();

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
