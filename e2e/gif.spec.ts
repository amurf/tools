import { Buffer } from 'node:buffer';
import { expect, test, type Page } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

interface SyntheticVideoFixture {
  readonly buffer: Buffer;
  readonly mimeType: string;
  readonly name: string;
}

async function makeSyntheticVideoFixture(page: Page): Promise<SyntheticVideoFixture> {
  const result = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 120;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }

    const probeVideo = document.createElement('video');
    const candidates = [
      { mime: 'video/mp4', ext: 'mp4' },
      { mime: 'video/webm;codecs=vp8', ext: 'webm' },
      { mime: 'video/webm', ext: 'webm' },
    ];

    const chosen = candidates.find(
      (c) =>
        typeof MediaRecorder !== 'undefined' &&
        MediaRecorder.isTypeSupported(c.mime) &&
        probeVideo.canPlayType(c.mime) !== '',
    );

    if (!chosen || typeof canvas.captureStream !== 'function') {
      throw new Error('Browser cannot synthesize a playable MediaRecorder video fixture');
    }

    const stream = canvas.captureStream(15);
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream, { mimeType: chosen.mime });
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data);
      }
    });

    const stopped = new Promise<void>((resolve, reject) => {
      recorder.addEventListener('stop', () => resolve(), { once: true });
      recorder.addEventListener('error', () => reject(new Error('MediaRecorder failed')), {
        once: true,
      });
    });

    const colors = ['#dc2626', '#16a34a', '#2563eb', '#d97706', '#7c3aed'];
    let tick = 0;
    const drawFrame = () => {
      ctx.fillStyle = colors[tick % colors.length] ?? '#18181b';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#fafafa';
      ctx.fillRect((tick * 16) % (canvas.width - 24), 48, 24, 24);
      tick++;
    };

    drawFrame();
    recorder.start(100);
    const interval = window.setInterval(drawFrame, 80);

    await new Promise((resolve) => window.setTimeout(resolve, 650));
    window.clearInterval(interval);
    recorder.stop();
    await stopped;

    for (const track of stream.getTracks()) {
      track.stop();
    }
    canvas.width = 0;
    canvas.height = 0;

    const blob = new Blob(chunks, { type: chosen.mime.split(';')[0] ?? chosen.mime });
    const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
    return {
      bytes,
      mimeType: blob.type,
      name: `synthetic-clip.${chosen.ext}`,
    };
  });

  return {
    buffer: Buffer.from(result.bytes),
    mimeType: result.mimeType,
    name: result.name,
  };
}

test.describe('Video to GIF & Frames (/gif)', () => {
  test('loads a synthetic video, exports a valid GIF89a and zero-EXIF PNG/ZIP frames, and wipes cleanly', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/gif', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Video to GIF & Frames' }),
    ).toBeVisible();

    const videoFixture = await makeSyntheticVideoFixture(page);
    expect(videoFixture.buffer.byteLength).toBeGreaterThan(256);

    await page.getByLabel('Choose video', { exact: true }).setInputFiles({
      name: videoFixture.name,
      mimeType: videoFixture.mimeType,
      buffer: videoFixture.buffer,
    });

    // Stage 2 active workbench with inspected native resolution
    await expect(page.getByText(/160×120 · \d+\.\d{2}s/)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel('Source video preview')).toBeVisible();

    // Shortcuts popover: `?` opens, `Esc` closes
    await page.keyboard.type('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toHaveCount(0);

    // Choose 5 fps for fast deterministic encoding and export GIF
    await page.getByRole('radio', { name: '5', exact: true }).click();
    const [gifDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export GIF \(\.gif\)/i }).click(),
    ]);
    expect(gifDownload.suggestedFilename()).toBe('synthetic-clip.gif');

    const gifBytes = await readDownloadBuffer(gifDownload);
    expect(gifBytes.subarray(0, 6).toString('ascii')).toBe('GIF89a');
    expect(gifBytes[gifBytes.length - 1]).toBe(0x3b);
    expect(gifBytes.toString('latin1')).toContain('NETSCAPE2.0');
    await expect(page.getByRole('img', { name: 'Encoded animated GIF preview' })).toBeVisible();

    // Switch to Frame Grab mode and capture a zero-EXIF PNG still frame
    await page.getByRole('radio', { name: 'Frame Grab' }).click();
    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Grab Frame \(\.png\)/i }).click(),
    ]);
    expect(pngDownload.suggestedFilename()).toMatch(/^synthetic-clip-frame-\d+\.\d{2}s\.png$/);

    const pngBytes = await readDownloadBuffer(pngDownload);
    expect(Array.from(pngBytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(pngBytes.toString('latin1')).not.toContain('Exif');
    await expect(page.getByRole('img', { name: 'Captured still frame preview' })).toBeVisible();

    // Switch to Multi-frame and extract 3 frames into a ZIP archive
    await page.getByRole('radio', { name: 'Multi-frame' }).click();
    await page.getByRole('radio', { name: '3', exact: true }).click();
    const [zipDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Extract 3 Frames \(\.zip\)/i }).click(),
    ]);
    expect(zipDownload.suggestedFilename()).toBe('synthetic-clip-frames.zip');
    const zipBytes = await readDownloadBuffer(zipDownload);
    expect(Array.from(zipBytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);

    // 1-Click Wipe clears state and returns to Stage 1
    await page.getByRole('button', { name: 'Wipe' }).click();
    await expect(page.getByText('Drop a video clip here')).toBeVisible();

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('works completely offline in Airplane Mode after Service Worker activation', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/gif', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Video to GIF & Frames' }),
    ).toBeVisible();

    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });

    // Reload once so the activated Service Worker cleanly controls /gif across Chromium & WebKit
    await page.reload({ waitUntil: 'networkidle' });

    // Warm up the lazy gif.worker chunk via one online run or direct cache?
    // Load & export once online so the lazy gif.worker module is cached in suite-lazy-assets,
    // then reload offline and verify full Airplane Mode encoding + frame extraction!
    const videoFixture = await makeSyntheticVideoFixture(page);

    await page.getByLabel('Choose video', { exact: true }).setInputFiles({
      name: videoFixture.name,
      mimeType: videoFixture.mimeType,
      buffer: videoFixture.buffer,
    });
    await expect(page.getByText(/160×120 · \d+\.\d{2}s/)).toBeVisible({ timeout: 10_000 });
    await page.getByRole('radio', { name: '5', exact: true }).click();
    await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export GIF \(\.gif\)/i }).click(),
    ]);
    await page.getByRole('button', { name: 'Wipe' }).click();
    await expect(page.getByText('Drop a video clip here')).toBeVisible();

    // Enter Airplane Mode (offline)
    await setOfflineMode(context, page, true);

    await page.getByLabel('Choose video', { exact: true }).setInputFiles({
      name: 'offline-clip.webm',
      mimeType: videoFixture.mimeType,
      buffer: videoFixture.buffer,
    });
    await expect(page.getByText(/160×120 · \d+\.\d{2}s/)).toBeVisible({ timeout: 10_000 });

    // Export GIF completely offline
    await page.getByRole('radio', { name: '5', exact: true }).click();
    const [offlineGif] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export GIF \(\.gif\)/i }).click(),
    ]);
    const offlineGifBytes = await readDownloadBuffer(offlineGif);
    expect(offlineGifBytes.subarray(0, 6).toString('ascii')).toBe('GIF89a');
    expect(offlineGifBytes[offlineGifBytes.length - 1]).toBe(0x3b);

    // Grab still PNG completely offline
    await page.getByRole('radio', { name: 'Frame Grab' }).click();
    const [offlinePng] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Grab Frame \(\.png\)/i }).click(),
    ]);
    const offlinePngBytes = await readDownloadBuffer(offlinePng);
    expect(Array.from(offlinePngBytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
