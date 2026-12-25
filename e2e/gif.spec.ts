import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';
import { makePlayableVideoFixture } from './helpers/video.ts';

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

    const videoFixture = await makePlayableVideoFixture(page);
    expect(videoFixture.buffer.byteLength).toBeGreaterThan(256);

    await page.getByLabel('Choose video', { exact: true }).setInputFiles({
      name: videoFixture.name,
      mimeType: videoFixture.mimeType,
      buffer: videoFixture.buffer,
    });

    // Stage 2 active workbench with inspected native resolution
    await expect(page.getByText(/160×120 · \d+\.\d{2}s/)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel('Source video preview')).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Preview view' })).toHaveCount(0);

    // Shortcuts popover: `?` opens with canonical ⌘/Ctrl + S notation, `Esc` closes
    await page.keyboard.type('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await expect(page.getByText('⌘/Ctrl + S')).toBeVisible();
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
    await expect(page.getByRole('radiogroup', { name: 'Preview view' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Encoded animated GIF preview' })).toBeVisible();

    // Switch to Frame Grab (Current frame) mode — trim/loop controls stay hidden
    await page.getByRole('radio', { name: 'Frame Grab' }).click();
    await expect(page.getByLabel('Trim start', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('switch', { name: /Loop trimmed range/i })).toHaveCount(0);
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

    // Switch to Multi-frame — trim controls reappear and extract 3 frames into a ZIP archive
    await page.getByRole('radio', { name: 'Multi-frame' }).click();
    await expect(page.getByLabel('Trim start', { exact: true })).toBeVisible();
    await page.getByRole('radio', { name: '3', exact: true }).click();
    const [zipDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Extract 3 Frames \(\.zip\)/i }).click(),
    ]);
    expect(zipDownload.suggestedFilename()).toBe('synthetic-clip-frames.zip');
    const zipBytes = await readDownloadBuffer(zipDownload);
    expect(Array.from(zipBytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const zipEntries = zipBytes.toString('latin1').match(/synthetic-clip-frame-\d+\.\d{2}s\.png/g);
    expect(new Set(zipEntries).size).toBe(3);

    // 1-Click Reset clears state and returns to Stage 1
    await page.getByRole('button', { name: 'Reset' }).click();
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

    // Load & export once online so the lazy gif.worker module is cached in suite-lazy-assets,
    // then reload offline and verify full Airplane Mode encoding + frame extraction
    const videoFixture = await makePlayableVideoFixture(page);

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
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Drop a video clip here')).toBeVisible();

    // Enter Airplane Mode (offline) and hard-reload /gif from Service Worker Cache Storage
    await setOfflineMode(context, page, true);
    await page.reload({ waitUntil: 'load' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Video to GIF & Frames' }),
    ).toBeVisible({ timeout: 10_000 });

    const offlineExt = videoFixture.name.endsWith('.mp4') ? 'mp4' : 'webm';
    await page.getByLabel('Choose video', { exact: true }).setInputFiles({
      name: `offline-clip.${offlineExt}`,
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
