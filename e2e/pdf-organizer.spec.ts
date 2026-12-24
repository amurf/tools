import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
} from './helpers/privacy.ts';

/**
 * Generates a minimal spec-valid multi-page PDF 1.4 with Helvetica text and an /Info dictionary.
 */
function makeFixturePdf(text: string, pageCount = 1): Buffer {
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  // Obj 1: Catalog, Obj 2: Pages, Obj 3: Helvetica font, Obj 4: Info
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(''); // placeholder for Pages (obj 2)
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push('<< /Title (Secret Source Title) /Author (Private Author) >>');

  for (let i = 0; i < pageCount; i++) {
    const contentStream = `BT /F1 18 Tf 24 340 Td (${text} ${i + 1}) Tj ET`;
    const contentObjNum = objects.length + 1;
    objects.push(
      `<< /Length ${Buffer.byteLength(contentStream, 'ascii')} >>\nstream\n${contentStream}\nendstream`,
    );
    const pageObjNum = objects.length + 1;
    pageObjNums.push(pageObjNum);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>`,
    );
  }

  objects[1] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageCount} >>`;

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
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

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

    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles([
        { name: 'alpha.pdf', mimeType: 'application/pdf', buffer: pdfA },
        { name: 'beta.pdf', mimeType: 'application/pdf', buffer: pdfB },
        { name: 'cover.png', mimeType: 'image/png', buffer: pngImg },
      ]);

    // 2 + 1 + 1 = 4 pages loaded with thumbnails rendered
    await expect(page.getByText(/4 pages/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('img', { name: /page 1 from alpha\.pdf/i })).toBeVisible({
      timeout: 20_000,
    });

    // Rotate page 1, move page 4 earlier, delete page 2 -> 3 pages remain
    await page.getByRole('button', { name: 'Rotate page 1 90 degrees' }).click();
    await page.getByRole('button', { name: 'Move page 4 earlier' }).click();
    await page.getByRole('button', { name: 'Delete page 2' }).click();
    await expect(page.getByText(/3 pages/i)).toBeVisible();

    // Export merged PDF and verify Info metadata stripped + 3 pages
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

    // Split to ZIP and verify PKZIP contains 3 individual PDFs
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
});
