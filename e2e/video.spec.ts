import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';
import { makeSyntheticMp4Fixture, probeBrowserWebCodecs } from './helpers/video.ts';

test.describe('Offline Video Trimmer & Compressor (/video)', () => {
  test('displays calm unsupported-browser notice when WebCodecs is unavailable (zero console/CSP errors)', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.addInitScript(() => {
      const g = globalThis as Record<string, unknown>;
      g.VideoEncoder = undefined;
      g.VideoDecoder = undefined;
    });

    await page.goto('/video', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Video Trimmer & Compressor' }),
    ).toBeVisible();
    await expect(
      page.getByText(
        'Local video encoding is supported in Chrome, Safari 26+, and desktop Firefox.',
      ),
    ).toBeVisible();
    await expect(page.getByLabel('Choose video')).toHaveCount(0);

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('trims, compresses to a metadata-free MP4, wipes cleanly, and works offline in Airplane Mode', async ({
    browserName,
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/video', { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Video Trimmer & Compressor' }),
    ).toBeVisible();

    const probe = await probeBrowserWebCodecs(page);
    if (browserName === 'chromium') {
      expect(probe.supported, 'Chromium must support WebCodecs VideoEncoder').toBe(true);
    } else {
      test.skip(!probe.supported, `${browserName} build lacks WebCodecs VideoEncoder`);
    }

    // Activate Service Worker for offline testing later
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW did not activate');
    });
    await page.reload({ waitUntil: 'networkidle' });

    const mp4Fixture = await makeSyntheticMp4Fixture(page, probe);
    expect(mp4Fixture.subarray(4, 8).toString('ascii')).toBe('ftyp');
    expect(mp4Fixture.toString('latin1')).toContain('Private Family Clip');
    expect(mp4Fixture.toString('latin1')).toContain('37.7749');

    // Stage 1 -> Stage 2 intake
    await page.getByLabel('Choose video', { exact: true }).setInputFiles({
      name: 'phone-clip.mp4',
      mimeType: 'video/mp4',
      buffer: mp4Fixture,
    });

    await expect(page.getByRole('button', { name: /Export MP4/i })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/320×180 · 0:02\.0/)).toBeVisible();

    // Verify custom playhead scrub bar without native <video controls>
    await expect(page.getByLabel('Source video preview')).toHaveJSProperty('controls', false);
    await expect(page.getByLabel('Playhead', { exact: true })).toBeVisible();

    // Verify desktop inspector collapses and expands cleanly
    const collapseBtn = page.getByRole('button', { name: 'Collapse Export settings' });
    if (await collapseBtn.isVisible()) {
      await collapseBtn.click();
      await page.getByRole('button', { name: 'Expand Export settings' }).click();
    }

    // Adjust trim end to 1.0s and pick low custom bitrate so output is cleanly smaller than input
    const trimEndSlider = page.getByLabel('Trim end', { exact: true });
    await trimEndSlider.fill('1');

    // Expand Advanced to set an explicit low bitrate and inspect clean metadata note (no backticks)
    await page.getByRole('button', { name: /Advanced/i }).click();
    await expect(page.getByText(/Exported MP4s automatically strip/)).toBeVisible();
    const customBitrateInput = page.getByLabel('Custom video bitrate (kbps)', { exact: true });
    await customBitrateInput.fill('200');
    await customBitrateInput.blur();

    // Open shortcuts popover via `?` and dismiss with Escape
    await page.keyboard.type('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toHaveCount(0);

    // 1-click export builds and immediately downloads a clean, smaller MP4
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export MP4/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('phone-clip-trimmed.mp4');
    const outputBytes = await readDownloadBuffer(download);
    const outputLatin1 = outputBytes.toString('latin1');

    // Verify valid fast-start MP4 structure (`ftyp` + `moov`), smaller size, trimmed ~1.0s duration, and zero leaked metadata
    expect(outputBytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
    expect(outputLatin1).toContain('moov');
    expect(outputBytes.byteLength).toBeLessThan(mp4Fixture.byteLength);
    expect(outputLatin1).not.toContain('Private Family Clip');
    expect(outputLatin1).not.toContain('37.7749');
    expect(outputLatin1).not.toContain('TestPhone');

    const trimmedDuration = await page.evaluate(async (raw: number[]) => {
      const url = URL.createObjectURL(new Blob([new Uint8Array(raw)], { type: 'video/mp4' }));
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      try {
        await new Promise<void>((resolve, reject) => {
          video.addEventListener('loadedmetadata', () => resolve(), { once: true });
          video.addEventListener('error', () => reject(new Error('Failed to load exported MP4')), {
            once: true,
          });
          video.src = url;
        });
        return video.duration;
      } finally {
        URL.revokeObjectURL(url);
      }
    }, Array.from(outputBytes));
    expect(trimmedDuration).toBeGreaterThanOrEqual(0.7);
    expect(trimmedDuration).toBeLessThanOrEqual(1.35);

    // Verify Source/Output preview toggle appears after export
    await expect(page.getByRole('radio', { name: 'Output' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download MP4' })).toBeVisible();

    // 1-click Wipe / Reset returns to Stage 1
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByLabel('Choose video', { exact: true })).toBeVisible();

    // Switch to Airplane Mode (offline), hard-reload /video, and complete another export offline
    await setOfflineMode(context, page, true);
    await page.reload({ waitUntil: 'load' });
    await expect(page.getByLabel('Choose video', { exact: true })).toBeVisible({ timeout: 10_000 });

    await page.getByLabel('Choose video', { exact: true }).setInputFiles({
      name: 'offline-clip.mp4',
      mimeType: 'video/mp4',
      buffer: mp4Fixture,
    });
    await expect(page.getByRole('button', { name: /Export MP4/i })).toBeVisible({
      timeout: 15_000,
    });

    const [offlineDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export MP4/i }).click(),
    ]);
    const offlineBytes = await readDownloadBuffer(offlineDownload);
    expect(offlineBytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
    expect(offlineBytes.toString('latin1')).not.toContain('Private Family Clip');

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
