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
import {
  makePlayableVideoFixture,
  makeSyntheticMp4Fixture,
  probeBrowserWebCodecs,
} from './helpers/video.ts';

declare global {
  interface Window {
    suitePersistCalled?: boolean;
  }
}

test.describe('Full Offline Warm-Up & Airplane Mode Across All Routes (#13)', () => {
  test('warms all standard tools from /about (without storage.persist) and runs every route offline', async ({
    context,
    page,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.addInitScript(() => {
      window.suitePersistCalled = false;
      if ('storage' in navigator && typeof navigator.storage.persist === 'function') {
        const orig = navigator.storage.persist.bind(navigator.storage);
        navigator.storage.persist = () => {
          window.suitePersistCalled = true;
          return orig();
        };
      }
    });

    await page.goto('/about', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload({ waitUntil: 'networkidle' });

    await expect(
      page.getByText(
        'On Safari, add to Home Screen so cached tools stay available offline beyond 7 days.',
      ),
    ).toBeVisible();

    const warmupBtn = page.getByRole('button', { name: /download all tools for offline use/i });
    await expect(warmupBtn).toBeVisible();
    await warmupBtn.click();

    await expect(
      page.getByText(/all \d+ (?:standard )?tools, workers, and wasm modules are cached locally/i),
    ).toBeVisible({ timeout: 30_000 });

    expect(await page.evaluate(() => window.suitePersistCalled)).toBe(false);

    const pngBytes = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 96;
      c.height = 64;
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('no ctx');
      ctx.fillStyle = '#18181b';
      ctx.fillRect(0, 0, 96, 64);
      const blob = await new Promise<Blob>((resolve, reject) => {
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
      });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    const pngBuf = Buffer.from(pngBytes);
    const pdfBuf = makeFixturePdf('Offline Warmup PDF');
    const gifFixture = await makePlayableVideoFixture(page);
    const videoProbe = await probeBrowserWebCodecs(page);
    const mp4Buf = videoProbe.supported ? await makeSyntheticMp4Fixture(page, videoProbe) : null;

    // Switch to full Airplane Mode (never visited /lock, /compress, /edit, or /pdf yet!)
    await setOfflineMode(context, page, true);

    // /about manual diagnostics opens cleanly offline (precached in SW)
    await page.getByRole('button', { name: /diagnostics & bug report/i }).click();
    await expect(page.getByRole('region', { name: /scrubbed diagnostics/i })).toBeVisible();

    // Verify `/` offline
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: 'Suite' })).toBeVisible();

    // Verify `/lock` offline (Argon2id WASM worker)
    await page.goto('/lock', { waitUntil: 'load' });
    await expect(page.getByLabel('Secret text')).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('Secret text').fill('Offline flight secret');
    await page.getByLabel('Passphrase', { exact: true }).fill('airplane-pass');
    await page.getByRole('button', { name: 'Lock secret' }).click();
    await expect(page.getByLabel('Encrypted secret output')).toContainText('/lock#', {
      timeout: 15_000,
    });

    // Verify `/compress` offline (WebP WASM encoder)
    await page.goto('/compress', { waitUntil: 'load' });
    await page.getByLabel('Choose images', { exact: true }).setInputFiles({
      name: 'offline-img.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });
    await expect(page.getByRole('link', { name: /download offline-img\.png/i })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole('radio', { name: 'WebP' }).click();
    const webpLink = page.getByRole('link', { name: /download offline-img\.webp/i });
    await expect(webpLink).toBeVisible({ timeout: 20_000 });
    const [webpDownload] = await Promise.all([page.waitForEvent('download'), webpLink.click()]);
    const webpBytes = await readDownloadBuffer(webpDownload);
    expect(webpBytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(webpBytes.subarray(8, 12).toString('ascii')).toBe('WEBP');

    // Verify `/edit` offline (exifr + 1-click lossless binary metadata strip)
    await page.goto('/edit', { waitUntil: 'load' });
    await page.getByLabel('Choose image', { exact: true }).setInputFiles({
      name: 'offline-edit.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });
    const stripBtn = page.getByRole('button', { name: /strip metadata losslessly/i });
    await expect(stripBtn).toBeVisible({ timeout: 10_000 });
    const [editDownload] = await Promise.all([page.waitForEvent('download'), stripBtn.click()]);
    expect(editDownload.suggestedFilename()).toBe('offline-edit-clean.png');
    const editBytes = await readDownloadBuffer(editDownload);
    expect(Array.from(editBytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    // Verify `/pdf` offline (pdfjs-dist thumbnail worker + 1-click @cantoo/pdf-lib export)
    await page.goto('/pdf', { waitUntil: 'load' });
    await page.getByLabel('Choose PDFs or images', { exact: true }).setInputFiles({
      name: 'offline-doc.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    await expect(page.getByRole('img', { name: /page 1 from offline-doc\.pdf/i })).toBeVisible({
      timeout: 20_000,
    });
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export pdf \(1\)/i }).click(),
    ]);
    const exportedPdf = await readDownloadBuffer(pdfDownload);
    expect(exportedPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Verify `/pdf-compress` offline (qpdf-wasm worker)
    await page.goto('/pdf-compress', { waitUntil: 'load' });
    await page.getByLabel('Choose PDFs', { exact: true }).setInputFiles({
      name: 'offline-compress.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    const compressDownloadLink = page.getByRole('link', { name: 'Download PDF' });
    await expect(compressDownloadLink).toBeVisible({ timeout: 25_000 });
    const [compressDownload] = await Promise.all([
      page.waitForEvent('download'),
      compressDownloadLink.click(),
    ]);
    expect((await readDownloadBuffer(compressDownload)).subarray(0, 5).toString('ascii')).toBe(
      '%PDF-',
    );

    // Verify `/pdf-to-image` offline (pdfjs-dist renderer + PNG export)
    await page.goto('/pdf-to-image', { waitUntil: 'load' });
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'offline-pages.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    await expect(page.getByRole('img', { name: /thumbnail of page 1/i })).toBeVisible({
      timeout: 20_000,
    });
    const [imgDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export png/i }).click(),
    ]);
    expect(imgDownload.suggestedFilename()).toBe('offline-pages-page-01.png');
    const exportedPng = await readDownloadBuffer(imgDownload);
    expect(exportedPng.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    // Verify `/pdf-to-md` offline (pdfjs-dist text extraction + Markdown export)
    await page.goto('/pdf-to-md', { waitUntil: 'load' });
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'offline-md.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    await expect(page.getByRole('textbox', { name: 'Converted Markdown' })).toHaveValue(
      /Offline Warmup PDF/,
      { timeout: 20_000 },
    );

    // Verify `/sign` offline (signature & date stamping via @suite/engine-pdf)
    await page.goto('/sign', { waitUntil: 'load' });
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'offline-sign.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    const signDateRadio = page.getByRole('radio', { name: 'Date' });
    await expect(signDateRadio).toBeVisible({ timeout: 20_000 });
    await signDateRadio.click();
    const signDateBtn = page.getByRole('button', { name: 'Place date stamp' });
    await expect(signDateBtn).toBeVisible({ timeout: 10_000 });
    await signDateBtn.click();
    const [signDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export flattened pdf/i }).click(),
    ]);
    expect((await readDownloadBuffer(signDownload)).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Verify `/fill` offline (PDF form filling via @suite/engine-pdf)
    await page.goto('/fill', { waitUntil: 'load' });
    await page.getByLabel('Choose PDF', { exact: true }).setInputFiles({
      name: 'offline-fill.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    const fillCanvas = page.getByRole('img', { name: /pdf page 1 form canvas/i });
    await expect(fillCanvas).toBeVisible({ timeout: 20_000 });
    await page
      .getByRole('radiogroup', { name: 'Placement tool mode' })
      .getByRole('radio', { name: 'Text' })
      .click();
    const fillBox = await fillCanvas.boundingBox();
    expect(fillBox).not.toBeNull();
    if (!fillBox) throw new Error('Expected PDF form canvas box');
    await page.mouse.click(fillBox.x + fillBox.width * 0.5, fillBox.y + fillBox.height * 0.35);
    const [fillDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /export flattened pdf/i }).click(),
    ]);
    expect((await readDownloadBuffer(fillDownload)).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Verify `/invoice` offline (vector PDF export via @suite/engine-pdf)
    await page.goto('/invoice', { waitUntil: 'load' });
    await expect(page.getByLabel('Business / sender name')).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('Business / sender name').fill('Airplane Studio');
    await page.getByLabel('Unit price').fill('50.00');
    const [invoiceDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /download pdf/i }).click(),
    ]);
    const exportedInvoice = await readDownloadBuffer(invoiceDownload);
    expect(exportedInvoice.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Verify `/resume` offline (@suite/engine-pdf vector PDF export)
    await page.goto('/resume', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Load sample' }).click();
    const [resumeDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download PDF' }).click(),
    ]);
    expect((await readDownloadBuffer(resumeDownload)).subarray(0, 5).toString('ascii')).toBe(
      '%PDF-',
    );

    // Verify `/passport` offline (passport framing + EXIF-free JPEG export)
    await page.goto('/passport', { waitUntil: 'load' });
    await page.getByLabel('Choose photo', { exact: true }).setInputFiles({
      name: 'offline-passport.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });
    const passportExportBtn = page.getByRole('button', { name: /Export JPEG \(<= 240 KB\)/i });
    await expect(passportExportBtn).toBeVisible({ timeout: 15_000 });
    const [passportDownload] = await Promise.all([
      page.waitForEvent('download'),
      passportExportBtn.click(),
    ]);
    const passportJpeg = await readDownloadBuffer(passportDownload);
    expect(passportJpeg[0]).toBe(0xff);
    expect(passportJpeg[1]).toBe(0xd8);

    // Verify `/stitch` offline (image stitching + PNG export)
    await page.goto('/stitch', { waitUntil: 'load' });
    await page.getByLabel('Choose images', { exact: true }).setInputFiles([
      { name: 'offline-a.png', mimeType: 'image/png', buffer: pngBuf },
      { name: 'offline-b.png', mimeType: 'image/png', buffer: pngBuf },
    ]);
    const stitchExportBtn = page.getByRole('button', { name: 'Export PNG' });
    await expect(stitchExportBtn).toBeVisible({ timeout: 15_000 });
    const [stitchDownload] = await Promise.all([
      page.waitForEvent('download'),
      stitchExportBtn.click(),
    ]);
    const stitchedPng = await readDownloadBuffer(stitchDownload);
    expect(stitchedPng.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    // Verify `/scan` offline (perspective dewarp worker + metadata-free PDF export)
    await page.goto('/scan', { waitUntil: 'load' });
    await page.getByLabel('Choose photos', { exact: true }).setInputFiles({
      name: 'offline-scan.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });
    const scanExportBtn = page.getByRole('button', { name: /export pdf \(1\)/i });
    await expect(scanExportBtn).toBeVisible({ timeout: 15_000 });
    const [scanDownload] = await Promise.all([
      page.waitForEvent('download'),
      scanExportBtn.click(),
    ]);
    expect((await readDownloadBuffer(scanDownload)).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Verify `/gif` offline (GIF encoder worker + frame capture — works across both Chromium & WebKit)
    await page.goto('/gif', { waitUntil: 'load' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Video to GIF & Frames' }),
    ).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('Choose video', { exact: true }).setInputFiles({
      name: gifFixture.name,
      mimeType: gifFixture.mimeType,
      buffer: gifFixture.buffer,
    });
    const gifExportBtn = page.getByRole('button', { name: /Export GIF \(\.gif\)/i });
    await expect(gifExportBtn).toBeVisible({ timeout: 15_000 });
    await page.getByRole('radio', { name: '5', exact: true }).click();
    const [gifDownload] = await Promise.all([page.waitForEvent('download'), gifExportBtn.click()]);
    const exportedGif = await readDownloadBuffer(gifDownload);
    expect(exportedGif.subarray(0, 6).toString('ascii')).toBe('GIF89a');

    // Verify `/video` offline (WebCodecs + lazy mediabunny Worker MP4 export, or calm fallback notice on WebKit)
    await page.goto('/video', { waitUntil: 'load' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Video Trimmer & Compressor' }),
    ).toBeVisible({ timeout: 10_000 });
    if (mp4Buf) {
      await page.getByLabel('Choose video', { exact: true }).setInputFiles({
        name: 'offline-video.mp4',
        mimeType: 'video/mp4',
        buffer: mp4Buf,
      });
      const videoExportBtn = page.getByRole('button', { name: /export mp4/i });
      await expect(videoExportBtn).toBeVisible({ timeout: 15_000 });
      const [videoDownload] = await Promise.all([
        page.waitForEvent('download'),
        videoExportBtn.click(),
      ]);
      const exportedVideo = await readDownloadBuffer(videoDownload);
      expect(exportedVideo.subarray(4, 8).toString('ascii')).toBe('ftyp');
    } else {
      await expect(
        page.getByText(
          'Requires WebCodecs (supported in Chrome, Safari 26+, and desktop Firefox).',
        ),
      ).toBeVisible();
    }

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('downloads individual tools from /about and Tool footer and runs them in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload({ waitUntil: 'networkidle' });

    // 1. Home index renders clean hairline cards with zero per-card offline download buttons
    await expect(page.getByRole('navigation', { name: 'Tools' }).getByRole('button')).toHaveCount(
      0,
    );

    // 2. Navigate to /about and pick individual standard tools (/lock and /invoice) without downloading all
    await page.getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await page.getByRole('button', { name: /choose individual tools/i }).click();

    const saveLockBtn = page.getByRole('button', { name: /save secret locker offline/i });
    await expect(saveLockBtn).toBeVisible();
    await saveLockBtn.click();
    await expect(page.getByRole('status', { name: /secret locker offline ready/i })).toBeVisible({
      timeout: 20_000,
    });

    // Confirm another tool was NOT cached by saving only Secret Locker
    await expect(
      page.getByRole('button', { name: /save pdf organizer & redactor offline/i }),
    ).toBeVisible();

    const saveInvoiceBtn = page.getByRole('button', {
      name: /save invoice & receipt generator offline/i,
    });
    await expect(saveInvoiceBtn).toBeVisible();
    await saveInvoiceBtn.click();
    await expect(
      page.getByRole('status', { name: /invoice & receipt generator offline ready/i }),
    ).toBeVisible({ timeout: 20_000 });

    // 3. Open /edit online and save it offline via the quiet Tool footer cue
    await page.goto('/edit', { waitUntil: 'networkidle' });
    const footerSaveBtn = page.getByRole('button', {
      name: /save image editor & redactor offline/i,
    });
    await expect(footerSaveBtn).toBeVisible();
    await footerSaveBtn.click();
    await expect(page.getByLabel(/image editor & redactor offline ready/i)).toBeVisible({
      timeout: 20_000,
    });

    // Prepare a small PNG buffer online before switching to Airplane Mode
    const soloPngBytes = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 48;
      c.height = 48;
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('no ctx');
      ctx.fillStyle = '#18181b';
      ctx.fillRect(0, 0, 48, 48);
      const blob = await new Promise<Blob>((resolve, reject) => {
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
      });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    const soloPngBuf = Buffer.from(soloPngBytes);

    // Switch to full Airplane Mode and verify all 3 individually saved tools execute end-to-end offline
    await setOfflineMode(context, page, true);

    // /lock works offline (never visited /lock while online!) and shows Offline ready in footer
    await page.goto('/lock', { waitUntil: 'load' });
    await expect(page.getByLabel('Secret text')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel(/secret locker offline ready/i)).toBeVisible();
    await page.getByLabel('Secret text').fill('Single-tool offline secret');
    await page.getByLabel('Passphrase', { exact: true }).fill('solo-pass');
    await page.getByRole('button', { name: 'Lock secret' }).click();
    await expect(page.getByLabel('Encrypted secret output')).toContainText('/lock#', {
      timeout: 15_000,
    });

    // /invoice exports a PDF offline (verifies lazy @suite/engine-pdf chunk was cached by /about picker)
    await page.goto('/invoice', { waitUntil: 'load' });
    await expect(page.getByLabel('Business / sender name')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel(/invoice & receipt generator offline ready/i)).toBeVisible();
    await page.getByLabel('Business / sender name').fill('Solo Offline Studio');
    const [soloInvoiceDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /download pdf/i }).click(),
    ]);
    expect((await readDownloadBuffer(soloInvoiceDl)).subarray(0, 5).toString('ascii')).toBe(
      '%PDF-',
    );

    // /edit strips a PNG offline after hard reload (verifies lazy exifr/engine chunks cached by Tool footer)
    await page.goto('/edit', { waitUntil: 'load' });
    await expect(page.getByLabel('Choose image', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel(/image editor & redactor offline ready/i)).toBeVisible();
    await page.getByLabel('Choose image', { exact: true }).setInputFiles({
      name: 'solo-edit.png',
      mimeType: 'image/png',
      buffer: soloPngBuf,
    });
    const soloStripBtn = page.getByRole('button', { name: /strip metadata losslessly/i });
    await expect(soloStripBtn).toBeVisible({ timeout: 10_000 });
    const [soloEditDl] = await Promise.all([page.waitForEvent('download'), soloStripBtn.click()]);
    expect(Array.from((await readDownloadBuffer(soloEditDl)).subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    // Home page loads cleanly offline with zero per-card offline controls
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: 'Suite' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Tools' }).getByRole('button')).toHaveCount(
      0,
    );

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
