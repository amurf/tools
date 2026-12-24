import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

/**
 * Generates a synthetically bloated valid PDF containing uncompressed repetitive streams,
 * unreferenced orphan objects, and Info + XMP metadata so real `qpdf-wasm` compaction
 * produces a measurably smaller PDF without external fixture binaries.
 */
function makeBloatedFixturePdf(label: string): Buffer {
  const repeatedLines: string[] = [];
  for (let i = 1; i <= 40; i += 1) {
    repeatedLines.push(`BT /F1 12 Tf 24 ${760 - i * 16} Td (${label} Line ${i}) Tj ET`);
  }
  const contentStream = repeatedLines.join('\n');
  const orphanBloat = 'ORPHAN_UNREFERENCED_STREAM_DATA_'.repeat(500);
  const xmpStream =
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta>SecretXMPPayload</x:xmpmeta>';

  const objects: string[] = [
    // 1: Catalog with XMP Metadata
    '<< /Type /Catalog /Pages 2 0 R /Metadata 6 0 R >>',
    // 2: Pages
    '<< /Type /Pages /Kids [5 0 R] /Count 1 >>',
    // 3: Font
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    // 4: Info metadata (to verify strip)
    '<< /Title (Secret Tax Filing) /Author (Private Taxpayer) >>',
    // 5: Page
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 7 0 R >>',
    // 6: XMP Metadata stream
    `<< /Type /Metadata /Subtype /XML /Length ${Buffer.byteLength(xmpStream, 'ascii')} >>\nstream\n${xmpStream}\nendstream`,
    // 7: Uncompressed content stream
    `<< /Length ${Buffer.byteLength(contentStream, 'ascii')} >>\nstream\n${contentStream}\nendstream`,
    // 8: Unreferenced orphan bloat stream (garbage-collected by qpdf-wasm)
    `<< /Length ${Buffer.byteLength(orphanBloat, 'ascii')} >>\nstream\n${orphanBloat}\nendstream`,
    // 9: Second unreferenced orphan bloat stream
    `<< /Length ${Buffer.byteLength(orphanBloat, 'ascii')} >>\nstream\n${orphanBloat}\nendstream`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${i + 1} 0 obj\n${objects[i] ?? ''}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

function makeSignedFixturePdf(): Buffer {
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Annots [4 0 R] >>',
    '<< /Type /Annot /Subtype /Widget /FT /Sig /T (Signature1) /Rect [20 20 120 50] /P 3 0 R >>',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${i + 1} 0 obj\n${objects[i] ?? ''}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

function makeEncryptedFixturePdf(): Buffer {
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>',
    '<< /Filter /Standard /V 1 /R 2 /O (01234567890123456789012345678901) /U (01234567890123456789012345678901) /P -4 >>',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${i + 1} 0 obj\n${objects[i] ?? ''}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 4 0 R /ID [<0123456789abcdef> <0123456789abcdef>] >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

test.describe('Offline PDF Size Compressor (/pdf-compress)', () => {
  test('compresses a bloated PDF with qpdf-wasm, strips metadata, warns on /Sig, and rejects encrypted PDFs', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/pdf-compress', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'PDF Size Compressor' }),
    ).toBeVisible();
    await expect(page.getByText('Stays on your device')).toBeVisible();

    // 1. Encrypted PDF fails cleanly inline
    await page.getByLabel('Choose PDFs', { exact: true }).setInputFiles({
      name: 'protected.pdf',
      mimeType: 'application/pdf',
      buffer: makeEncryptedFixturePdf(),
    });
    await expect(page.getByRole('alert')).toContainText(/password-protected or encrypted/i);

    // 2. Bloated PDF shrinks significantly under default Lossless mode (real qpdf-wasm in Worker)
    const bloatedBuf = makeBloatedFixturePdf('Tax Filing 2026');
    await page.getByLabel('Choose PDFs', { exact: true }).setInputFiles({
      name: 'tax-return.pdf',
      mimeType: 'application/pdf',
      buffer: bloatedBuf,
    });

    const downloadLink = page.getByRole('link', { name: 'Download PDF' });
    await expect(downloadLink).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText(/^-\d+\.\d%$/)).toBeVisible();

    const [pdfDownload] = await Promise.all([page.waitForEvent('download'), downloadLink.click()]);
    expect(pdfDownload.suggestedFilename()).toBe('tax-return-compressed.pdf');
    const compressedBytes = await readDownloadBuffer(pdfDownload);
    expect(compressedBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(compressedBytes.byteLength).toBeLessThan(bloatedBuf.byteLength * 0.5);

    // Verify Info + XMP metadata stripped
    const asciiText = compressedBytes.toString('latin1');
    expect(asciiText).not.toContain('Secret Tax Filing');
    expect(asciiText).not.toContain('SecretXMPPayload');

    // 3. Switch to Balanced mode & verify page 1 preview frame renders
    await page.getByRole('radio', { name: 'Balanced' }).click();
    await expect(downloadLink).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText('Original (p. 1) / Compressed (p. 1)')).toBeVisible();

    // 4. Reset back to Stage 1 and test /Sig digital signature warning
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop PDF files here')).toBeVisible();

    await page.getByLabel('Choose PDFs', { exact: true }).setInputFiles({
      name: 'signed-contract.pdf',
      mimeType: 'application/pdf',
      buffer: makeSignedFixturePdf(),
    });
    await expect(page.getByText(/digital signature detected/i)).toBeVisible({ timeout: 15_000 });
    await expect(downloadLink).toBeVisible({ timeout: 25_000 });

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('exports batch ZIP, runs offline in Airplane Mode, and handles uncached WASM with Retry', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/pdf-compress', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });
    await page.reload({ waitUntil: 'networkidle' });

    const pdfA = makeBloatedFixturePdf('Visa Document Alpha');
    const pdfB = makeBloatedFixturePdf('Visa Document Beta');

    await page.getByLabel('Choose PDFs', { exact: true }).setInputFiles([
      { name: 'alpha.pdf', mimeType: 'application/pdf', buffer: pdfA },
      { name: 'beta.pdf', mimeType: 'application/pdf', buffer: pdfB },
    ]);

    const zipBtn = page.getByRole('button', { name: /download all \(2\) \(\.zip\)/i });
    await expect(zipBtn).toBeVisible({ timeout: 30_000 });

    const [zipDownload] = await Promise.all([page.waitForEvent('download'), zipBtn.click()]);
    expect(zipDownload.suggestedFilename()).toBe('compressed-pdfs.zip');
    const zipBytes = await readDownloadBuffer(zipDownload);
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);
    const zipText = zipBytes.toString('latin1');
    expect(zipText).toContain('alpha-compressed.pdf');
    expect(zipText).toContain('beta-compressed.pdf');

    // Airplane Mode with cached qpdf.wasm: re-compress offline in Balanced mode
    await setOfflineMode(context, page, true);
    await page.getByRole('radio', { name: 'Balanced' }).click();
    await expect(zipBtn).toBeEnabled({ timeout: 25_000 });

    // Simulate uncached qpdf.wasm while offline: purge cached .wasm and abort network fetches
    await page.route('**/*.wasm', (route) => route.abort());
    await page.evaluate(async () => {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        const cache = await caches.open(name);
        const keys = await cache.keys();
        for (const req of keys) {
          if (req.url.endsWith('.wasm')) {
            await cache.delete(req);
          }
        }
      }
    });

    await page.getByRole('radio', { name: 'Smallest' }).click();
    await expect(page.getByText(/qpdf webassembly engine is not cached offline yet/i)).toBeVisible({
      timeout: 20_000,
    });
    const retryBtn = page.getByRole('button', { name: 'Retry' });
    await expect(retryBtn).toBeVisible();

    // Restore connectivity and click Retry to verify recovery
    await page.unroute('**/*.wasm');
    await setOfflineMode(context, page, false);
    await retryBtn.click();
    await expect(zipBtn).toBeEnabled({ timeout: 25_000 });

    await assertZeroStorageAndNoInlineScripts(page, record, {
      allowExpectedOfflineFetchErrors: true,
    });
  });
});
