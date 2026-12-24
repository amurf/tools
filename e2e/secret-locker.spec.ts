import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
} from './helpers/privacy.ts';

test.describe('Secret Locker (/lock) — Text #fragment & Armored Block', () => {
  test('round-trips #fragment link, armored block (>4 KB), Clear/Wipe, keyboard shortcuts, and offline mode', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/lock', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1, name: 'Secret Locker' })).toBeVisible();

    // Wait for SW ready so offline verification works later
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });

    // Generate passphrase + lock short text (<= 4 KB) into #fragment link
    await page.getByLabel('Secret text').fill('Launch code alpha-9912');
    await page.getByRole('button', { name: /generate passphrase/i }).click();
    const passphrase = await page.getByLabel('Passphrase', { exact: true }).inputValue();
    expect(passphrase.split('-')).toHaveLength(5);

    await page.getByRole('button', { name: 'Lock secret' }).click();

    const codeBlock = page.locator('pre code').first();
    await expect(codeBlock).toBeVisible({ timeout: 15_000 });
    const shareUrl = (await codeBlock.textContent()) ?? '';
    expect(shareUrl).toContain('/lock#');

    // Open the #fragment URL directly -> lands in Unlock mode with passphrase auto-focused
    await page.goto(shareUrl, { waitUntil: 'networkidle' });
    const unlockPassphraseInput = page.getByLabel('Passphrase', { exact: true });
    await expect(unlockPassphraseInput).toBeFocused({ timeout: 10_000 });

    // Wrong passphrase rejected cleanly
    await unlockPassphraseInput.fill('wrong-passphrase');
    await page.getByRole('button', { name: 'Unlock secret' }).click();
    await expect(page.getByRole('alert')).toContainText(/wrong passphrase/i, { timeout: 15_000 });

    // Right passphrase decrypts cleanly
    await unlockPassphraseInput.fill(passphrase);
    await page.getByRole('button', { name: 'Unlock secret' }).click();
    await expect(page.getByText('Launch code alpha-9912')).toBeVisible({ timeout: 15_000 });

    // Clear / Wipe clears decrypted state AND scrubs #fragment via history.replaceState
    await page.getByRole('button', { name: 'Clear / Wipe' }).first().click();
    expect(await page.evaluate(() => window.location.hash)).toBe('');
    await expect(page.getByText('Launch code alpha-9912')).toHaveCount(0);

    // Keyboard shortcuts popover via ? (safe outside inputs) and close via Esc
    await page.getByRole('heading', { level: 1, name: 'Secret Locker' }).click();
    await page.keyboard.type('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toHaveCount(0);

    // > 4 KB plaintext automatically switches to copyable armored text block
    await page.getByRole('radio', { name: 'Lock', exact: true }).click();
    const largeSecret = 'Zero-cloud secret paragraph 0123456789.\n'.repeat(120);
    await page.getByLabel('Secret text').fill(largeSecret);
    await page.getByLabel('Passphrase', { exact: true }).fill('offline-roundtrip-pass');
    await page.getByRole('button', { name: 'Lock secret' }).click();

    await expect(page.getByText('Encrypted armored block')).toBeVisible({ timeout: 15_000 });
    const armored = (await page.locator('pre code').first().textContent()) ?? '';
    expect(armored).toContain('-----BEGIN SUITE SECRET v1-----');
    expect(armored).toContain('-----END SUITE SECRET v1-----');

    // Airplane Mode offline Unlock round-trip (worker + chunks already cached!)
    await context.setOffline(true);
    await page.evaluate(() => {
      if (navigator.onLine) {
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      }
      window.dispatchEvent(new Event('offline'));
    });

    await page.getByRole('radio', { name: 'Unlock' }).click();
    await page.getByLabel(/encrypted link or armored block/i).fill(armored);
    await page.getByLabel('Passphrase', { exact: true }).fill('offline-roundtrip-pass');
    await page.getByRole('button', { name: 'Unlock secret' }).click();

    await expect(page.locator('pre code').first()).toContainText('Zero-cloud secret paragraph', {
      timeout: 15_000,
    });

    await context.setOffline(false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('round-trips encrypted .enc file download, auto-unlocks .enc drop/pick, supports cancel and offline mode', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/lock', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1, name: 'Secret Locker' })).toBeVisible();

    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });

    // Switch to File (.enc) mode and pick a local binary file
    await page.getByRole('radio', { name: 'File (.enc)' }).click();
    const originalContent = Buffer.from(
      'Top-secret local file payload 2026!\nBinary: \x00\x01\x02\xff',
    );
    await page.locator('input[type="file"]').setInputFiles({
      name: 'tax-statement.txt',
      mimeType: 'text/plain',
      buffer: originalContent,
    });

    await page.getByLabel('Passphrase', { exact: true }).fill('vault-file-pass-42');
    await page.getByRole('button', { name: 'Lock file (.enc)' }).click();

    const downloadEncLink = page.getByRole('link', { name: /download tax-statement\.txt\.enc/i });
    await expect(downloadEncLink).toBeVisible({ timeout: 15_000 });

    const [encDownload] = await Promise.all([
      page.waitForEvent('download'),
      downloadEncLink.click(),
    ]);
    expect(encDownload.suggestedFilename()).toBe('tax-statement.txt.enc');
    const encBuffer = await readDownloadBuffer(encDownload);
    expect(encBuffer.toString('latin1')).not.toContain('tax-statement.txt');

    // Switch to offline Airplane Mode, pick the .enc file -> auto-enters Unlock with passphrase focused
    await context.setOffline(true);
    await page.evaluate(() => {
      if (navigator.onLine) {
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      }
      window.dispatchEvent(new Event('offline'));
    });

    await page.locator('input[type="file"]').setInputFiles({
      name: 'tax-statement.txt.enc',
      mimeType: 'application/octet-stream',
      buffer: encBuffer,
    });

    const unlockPassphrase = page.getByLabel('Passphrase', { exact: true });
    await expect(unlockPassphrase).toBeFocused({ timeout: 5000 });
    await unlockPassphrase.fill('vault-file-pass-42');
    await page.getByRole('button', { name: 'Unlock file' }).click();

    const restoreLink = page.getByRole('link', { name: /download tax-statement\.txt/i });
    await expect(restoreLink).toBeVisible({ timeout: 15_000 });

    const [restoredDownload] = await Promise.all([
      page.waitForEvent('download'),
      restoreLink.click(),
    ]);
    expect(restoredDownload.suggestedFilename()).toBe('tax-statement.txt');
    const restoredBuffer = await readDownloadBuffer(restoredDownload);
    expect(restoredBuffer.equals(originalContent)).toBe(true);

    // Clear / Wipe revokes ObjectURLs and resets file state
    await page.getByRole('button', { name: 'Clear / Wipe' }).first().click();
    await expect(restoreLink).toHaveCount(0);

    await context.setOffline(false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
