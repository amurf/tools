import { expect, test, type Page } from '@playwright/test';
import { SUITE_ROUTES } from '../packages/core/src/index.ts';
import {
  IMMUTABLE_ASSET_CACHE_CONTROL,
  REQUIRED_CSP_DIRECTIVES,
  REQUIRED_SECURITY_HEADERS,
} from '../scripts/headers.mjs';

declare global {
  interface Window {
    suiteStorageWrites?: string[];
    suiteCspViolations?: string[];
  }
}

interface TelemetryRecord {
  externalRequests: string[];
  consoleErrors: string[];
  pageErrors: string[];
  cspViolations: string[];
}

function requireBaseOrigin(baseURL: string | undefined): string {
  if (!baseURL) {
    throw new Error('Playwright baseURL is required');
  }
  return new URL(baseURL).origin;
}

async function attachPrivacyMonitors(page: Page, baseOrigin: string): Promise<TelemetryRecord> {
  const record: TelemetryRecord = {
    externalRequests: [],
    consoleErrors: [],
    pageErrors: [],
    cspViolations: [],
  };

  await page.addInitScript(() => {
    const storageWrites: string[] = [];
    const cspViolations: string[] = [];
    window.suiteStorageWrites = storageWrites;
    window.suiteCspViolations = cspViolations;

    const origSetItem: unknown = Object.getOwnPropertyDescriptor(
      Storage.prototype,
      'setItem',
    )?.value;
    if (typeof origSetItem === 'function') {
      Storage.prototype.setItem = function (key: string, value: string) {
        storageWrites.push(`Storage.setItem(${key})`);
        Reflect.apply(origSetItem, this, [key, value]);
      };
    }

    const origRemoveItem: unknown = Object.getOwnPropertyDescriptor(
      Storage.prototype,
      'removeItem',
    )?.value;
    if (typeof origRemoveItem === 'function') {
      Storage.prototype.removeItem = function (key: string) {
        storageWrites.push(`Storage.removeItem(${key})`);
        Reflect.apply(origRemoveItem, this, [key]);
      };
    }

    if ('indexedDB' in window) {
      const origOpen = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name: string, version?: number) => {
        storageWrites.push(`indexedDB.open(${name})`);
        return origOpen(name, version);
      };
    }

    document.addEventListener('securitypolicyviolation', (event) => {
      cspViolations.push(`${event.violatedDirective}: ${event.blockedURI}`);
    });
  });

  page.on('request', (request) => {
    const url = request.url();
    if (url.startsWith('data:') || url.startsWith('blob:')) {
      return;
    }
    const origin = new URL(url).origin;
    if (origin !== baseOrigin) {
      record.externalRequests.push(url);
    }
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      record.consoleErrors.push(msg.text());
    }
  });

  page.on('pageerror', (error) => {
    record.pageErrors.push(error.message);
  });

  return record;
}

async function assertZeroStorageAndNoInlineScripts(page: Page, record: TelemetryRecord) {
  const snapshot = await page.evaluate(async () => {
    let idbCount = 0;
    if ('indexedDB' in window && typeof indexedDB.databases === 'function') {
      const dbs = await indexedDB.databases();
      idbCount = dbs.length;
    }
    const inlineScripts = document.querySelectorAll('script:not([src])').length;
    const inlineStyles = document.querySelectorAll('style').length;
    return {
      localStorageLength: localStorage.length,
      sessionStorageLength: sessionStorage.length,
      idbCount,
      storageWrites: window.suiteStorageWrites ?? [],
      cspViolations: window.suiteCspViolations ?? [],
      inlineScripts,
      inlineStyles,
    };
  });

  expect(record.externalRequests, 'Zero requests outside self origin').toEqual([]);
  expect(record.consoleErrors, 'Zero console errors').toEqual([]);
  expect(record.pageErrors, 'Zero uncaught page errors').toEqual([]);
  expect(snapshot.cspViolations, 'Zero CSP violations').toEqual([]);
  expect(snapshot.inlineScripts, 'Zero inline <script> tags').toBe(0);
  expect(snapshot.inlineStyles, 'Zero inline <style> tags').toBe(0);
  expect(snapshot.localStorageLength, 'Zero localStorage entries').toBe(0);
  expect(snapshot.sessionStorageLength, 'Zero sessionStorage entries').toBe(0);
  expect(snapshot.idbCount, 'Zero IndexedDB databases').toBe(0);
  expect(snapshot.storageWrites, 'Zero browser storage write calls').toEqual([]);
}

test.describe('Foundation Shell, Privacy Gate & Offline PWA', () => {
  test('enforces strict Cloudflare Pages security headers across routes and static assets', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    for (const route of SUITE_ROUTES) {
      const response = await page.goto(route, { waitUntil: 'networkidle' });
      expect(response, `Response for ${route}`).not.toBeNull();
      if (!response) {
        throw new Error(`Expected HTTP response for ${route}`);
      }
      expect(response.status()).toBe(200);

      const headers = response.headers();
      for (const directive of REQUIRED_CSP_DIRECTIVES) {
        expect(headers['content-security-policy']).toContain(directive);
      }
      for (const [name, expected] of Object.entries(REQUIRED_SECURITY_HEADERS)) {
        expect(headers[name]).toBe(expected);
      }
      expect(headers['cache-control']).toBe('no-cache');

      await assertZeroStorageAndNoInlineScripts(page, record);
    }

    // Verify /assets/* immutable caching header
    const assetUrl = await page.evaluate(() => {
      const link = document.querySelector<HTMLLinkElement>(
        'link[rel="stylesheet"][href^="/assets/"]',
      );
      return link?.getAttribute('href') ?? null;
    });
    expect(assetUrl).toBeTruthy();
    if (!assetUrl) {
      throw new Error('Expected stylesheet link under /assets/');
    }
    const assetResp = await page.request.get(assetUrl);
    expect(assetResp.status()).toBe(200);
    expect(assetResp.headers()['cache-control']).toBe(IMMUTABLE_ASSET_CACHE_CONTROL);
  });

  test('renders minimalist / index, /about Transparency Sheet, and optional Chromium install prompt', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1, name: 'Suite' })).toBeVisible();
    await expect(page.getByRole('status')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Update available/i })).toHaveCount(0);

    // Lists all 4 v1 Tools
    await expect(page.getByRole('link', { name: /PDF Organizer & Redactor/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Image Compress & Convert/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Image Editor & Redactor/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Secret Locker/i })).toBeVisible();

    // Navigate to /about via quiet footer cue
    await page.getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.getByRole('heading', { level: 1, name: 'About Suite' })).toBeVisible();
    await expect(page.getByRole('link', { name: /← Suite/i })).toHaveCount(0);

    // Three Transparency Sheet sections only (no permanent fourth section)
    await expect(page.locator('article section')).toHaveCount(3);
    await expect(page.getByRole('heading', { level: 2, name: "How it's private" })).toBeVisible();
    await expect(page.getByText(/DevTools Network tab/i)).toBeVisible();
    await expect(page.getByText(/Airplane Mode/i)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Open source' })).toBeVisible();
    await expect(page.getByRole('link', { name: /View repository on GitHub/i })).toHaveAttribute(
      'href',
      'https://github.com/amurf/privacy-apps',
    );
    await expect(page.getByRole('heading', { level: 2, name: 'Support' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Sponsor on GitHub/i })).toHaveAttribute(
      'href',
      'https://github.com/sponsors/amurf',
    );

    // Install button is hidden unless beforeinstallprompt fires
    const installButton = page.getByRole('button', { name: /Install Suite/i });
    await expect(installButton).toHaveCount(0);
    await page.evaluate(() => {
      const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: async () => {},
        userChoice: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
      });
      window.dispatchEvent(event);
    });
    await expect(installButton).toBeVisible();

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('follows OS light/dark color scheme, enforces >= 44px mobile touch targets, and honors reduced motion', async ({
    browser,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);

    // Light mode + mobile viewport
    const lightCtx = await browser.newContext({
      baseURL,
      colorScheme: 'light',
      viewport: { width: 390, height: 844 },
    });
    const lightPage = await lightCtx.newPage();
    const lightRecord = await attachPrivacyMonitors(lightPage, baseOrigin);
    await lightPage.goto('/', { waitUntil: 'networkidle' });

    const lightBg = await lightPage.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(lightBg).toBe('rgb(250, 250, 250)');

    // Check touch target sizes >= 44px on mobile
    const aboutBox = await lightPage.getByRole('link', { name: 'About' }).boundingBox();
    expect(aboutBox).not.toBeNull();
    expect(aboutBox?.height).toBeGreaterThanOrEqual(44);
    expect(aboutBox?.width).toBeGreaterThanOrEqual(44);

    // Check self-hosted variable font loaded
    const loadedFonts = await lightPage.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family);
    });
    expect(loadedFonts.some((family) => family.includes('Geist Variable'))).toBe(true);

    await assertZeroStorageAndNoInlineScripts(lightPage, lightRecord);
    await lightCtx.close();

    // Dark mode + reduced motion
    const darkCtx = await browser.newContext({
      baseURL,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      viewport: { width: 390, height: 844 },
    });
    const darkPage = await darkCtx.newPage();
    const darkRecord = await attachPrivacyMonitors(darkPage, baseOrigin);
    await darkPage.goto('/about', { waitUntil: 'networkidle' });

    const darkBg = await darkPage.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(darkBg).toBe('rgb(14, 15, 17)');

    const repoLinkBox = await darkPage
      .getByRole('link', { name: /View repository on GitHub/i })
      .boundingBox();
    expect(repoLinkBox).not.toBeNull();
    expect(repoLinkBox?.height).toBeGreaterThanOrEqual(44);
    expect(repoLinkBox?.width).toBeGreaterThanOrEqual(44);

    const transitionDuration = await darkPage.evaluate(() => {
      const link = document.querySelector('a');
      return link ? parseFloat(getComputedStyle(link).transitionDuration) : 0;
    });
    expect(transitionDuration).toBeLessThanOrEqual(0.001);

    await assertZeroStorageAndNoInlineScripts(darkPage, darkRecord);
    await darkCtx.close();
  });

  test('registers Service Worker, shows Offline · Ready when offline, and navigates / <-> /about in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/', { waitUntil: 'networkidle' });

    // Wait for Service Worker registration & activation
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) {
        throw new Error('Service Worker did not become active');
      }
    });

    // Reload once so the activated SW cleanly controls the document across both Chromium & WebKit
    await page.reload({ waitUntil: 'networkidle' });
    const hasController = await page.evaluate(() => navigator.serviceWorker.controller !== null);
    expect(hasController).toBe(true);

    // Online and up-to-date: status pill must remain hidden
    const offlinePill = page.getByRole('status');
    await expect(offlinePill).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Update available/i })).toHaveCount(0);

    // Switch to Airplane Mode (offline)
    await context.setOffline(true);
    // Ensure offline event is observed even if WebKit does not auto-fire window offline on setOffline
    await page.evaluate(() => {
      if (navigator.onLine) {
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      }
      window.dispatchEvent(new Event('offline'));
    });

    await expect(offlinePill).toBeVisible();
    await expect(offlinePill).toContainText('Offline · Ready');

    // Client-side SPA navigation / -> /about while offline
    await page.getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.getByRole('heading', { level: 1, name: 'About Suite' })).toBeVisible();

    // Full document navigation (hard reload) on /about while offline, served by Service Worker Cache Storage
    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: 'About Suite' })).toBeVisible();

    // Direct navigation back to / while offline, served by Service Worker Cache Storage
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1, name: 'Suite' })).toBeVisible();

    // Restore online status
    await context.setOffline(false);
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
      window.dispatchEvent(new Event('online'));
    });
    await expect(offlinePill).toHaveCount(0);

    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
