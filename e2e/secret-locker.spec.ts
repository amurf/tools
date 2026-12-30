import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  readDownloadBuffer,
  requireBaseOrigin,
  setOfflineMode,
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

    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('SW not active');
    });

    // Generate passphrase + lock short text (<= 4 KB) into #fragment link
    await page.getByLabel('Secret text').fill('Launch code alpha-9912');
    await page.getByRole('button', { name: /generate passphrase/i }).click();
    const passphrase = await page.getByLabel('Passphrase', { exact: true }).inputValue();
    expect(passphrase.split('-')).toHaveLength(6);

    await page.getByRole('button', { name: 'Lock secret' }).click();

    const encryptedOutput = page.getByLabel('Encrypted secret output');
    await expect(encryptedOutput).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('AES-256-GCM')).toHaveCount(0);
    const shareUrl = (await encryptedOutput.textContent())?.trim() ?? '';
    expect(shareUrl).toContain('/lock#');

    // Open the #fragment URL directly -> lands in Unlock mode with passphrase auto-focused
    await page.goto(shareUrl, { waitUntil: 'networkidle' });
    const unlockPassphraseInput = page.getByLabel('Passphrase', { exact: true });
    await expect(unlockPassphraseInput).toBeFocused({ timeout: 10_000 });

    // Wrong passphrase rejected cleanly while preserving #fragment for retry/refresh
    await unlockPassphraseInput.fill('wrong-passphrase');
    await page.getByRole('button', { name: 'Unlock secret' }).click();
    await expect(page.getByRole('alert')).toContainText(/wrong passphrase/i, { timeout: 15_000 });
    expect(await page.evaluate(() => window.location.hash)).not.toBe('');

    // Right passphrase decrypts cleanly and immediately scrubs #fragment from address bar
    await unlockPassphraseInput.fill(passphrase);
    await page.getByRole('button', { name: 'Unlock secret' }).click();
    await expect(page.getByText('Launch code alpha-9912')).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => window.location.hash)).toBe('');

    // Clear / Wipe clears decrypted state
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
    await page.getByRole('button', { name: 'Lock new' }).click();
    const largeSecret = 'Zero-cloud secret paragraph 0123456789.\n'.repeat(120);
    await page.getByLabel('Secret text').fill(largeSecret);
    await page.getByLabel('Passphrase', { exact: true }).fill('offline-roundtrip-pass');
    await page.getByRole('button', { name: 'Lock secret' }).click();

    await expect(page.getByText('Encrypted armored block')).toBeVisible({ timeout: 15_000 });
    const armored = (await page.getByLabel('Encrypted secret output').textContent())?.trim() ?? '';
    expect(armored).toContain('-----BEGIN SECRET LOCKER v1-----');
    expect(armored).toContain('-----END SECRET LOCKER v1-----');

    // Airplane Mode offline Unlock round-trip (worker + chunks already cached!)
    await setOfflineMode(context, page, true);

    await page.getByRole('button', { name: 'Unlock' }).click();
    await page.getByLabel(/encrypted link or armored block/i).fill(armored);
    await page.getByLabel('Passphrase', { exact: true }).fill('offline-roundtrip-pass');
    await page.getByRole('button', { name: 'Unlock secret' }).click();

    await expect(page.getByLabel('Decrypted secret output')).toContainText(
      'Zero-cloud secret paragraph',
      { timeout: 15_000 },
    );

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('round-trips encrypted .enc file download, auto-unlocks .enc drop/pick, and works offline', async ({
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
    await page.getByLabel('Choose file', { exact: true }).setInputFiles({
      name: 'tax-statement.txt',
      mimeType: 'text/plain',
      buffer: originalContent,
    });

    await page.getByLabel('Passphrase', { exact: true }).fill('vault-file-pass-42');
    const [encDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Lock file (.enc)' }).click(),
    ]);
    expect(encDownload.suggestedFilename()).toBe('tax-statement.txt.enc');
    const encBuffer = await readDownloadBuffer(encDownload);
    expect(encBuffer.toString('latin1')).not.toContain('tax-statement.txt');

    // Switch to offline Airplane Mode, pick the .enc file -> auto-enters Unlock with passphrase focused
    await setOfflineMode(context, page, true);

    await page.getByLabel('Replace file', { exact: true }).setInputFiles({
      name: 'tax-statement.txt.enc',
      mimeType: 'application/octet-stream',
      buffer: encBuffer,
    });

    // Auto-opening a .enc file hides the Text | File (.enc) format toggle
    await expect(page.getByRole('radiogroup', { name: 'Secret Locker format' })).toHaveCount(0);

    const unlockPassphrase = page.getByLabel('Passphrase', { exact: true });
    await expect(unlockPassphrase).toBeFocused({ timeout: 5000 });
    await unlockPassphrase.fill('vault-file-pass-42');
    const [restoredDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Unlock file' }).click(),
    ]);
    expect(restoredDownload.suggestedFilename()).toBe('tax-statement.txt');
    const restoredBuffer = await readDownloadBuffer(restoredDownload);
    expect(restoredBuffer.equals(originalContent)).toBe(true);

    // Clear / Wipe revokes ObjectURLs, resets file state, and restores the format toggle
    await page.getByRole('button', { name: 'Clear / Wipe' }).click();
    await expect(page.getByRole('radiogroup', { name: 'Secret Locker format' })).toBeVisible();
    await expect(
      page.getByText(/drop an encrypted \.enc file|drop any local file to encrypt/i),
    ).toBeVisible();

    await setOfflineMode(context, page, false);
    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
