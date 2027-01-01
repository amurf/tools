import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  TOOLS_NAME,
  TOOLS_ORIGIN,
  TOOLS_REPO_URL,
  TOOLS_ROUTES,
  TOOLS_SPONSORS_URL,
  TOOLS,
  TOOL_CATEGORIES,
  getRouteTitle,
} from '../packages/core/src/index.ts';
import {
  IMMUTABLE_ASSET_CACHE_CONTROL,
  REQUIRED_CSP_DIRECTIVES,
  REQUIRED_SECURITY_HEADERS,
} from '../scripts/headers.mjs';
import {
  assertZeroStorageAndNoInlineScripts,
  attachPrivacyMonitors,
  requireBaseOrigin,
  setOfflineMode,
} from './helpers/privacy.ts';

function hexToRgb(hex: string): string {
  return `rgb(${Number.parseInt(hex.slice(1, 3), 16)}, ${Number.parseInt(hex.slice(3, 5), 16)}, ${Number.parseInt(hex.slice(5, 7), 16)})`;
}

function readCanvasRgbFromTokens(): { light: string; dark: string } {
  const css = readFileSync(
    path.resolve(import.meta.dirname, '../packages/ui/src/styles/tokens.css'),
    'utf8',
  );
  const lightBlock = /:root\s*\{([\s\S]*?)\}/.exec(css)?.[1] ?? '';
  const darkBlock =
    /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([\s\S]*?)\}/.exec(css)?.[1] ?? '';
  const lightHex = /--ui-canvas:\s*(#[0-9a-f]{6})/i.exec(lightBlock)?.[1];
  const darkHex = /--ui-canvas:\s*(#[0-9a-f]{6})/i.exec(darkBlock)?.[1];
  if (!lightHex || !darkHex) {
    throw new Error('Could not parse --ui-canvas tokens from packages/ui/src/styles/tokens.css');
  }
  return { light: hexToRgb(lightHex), dark: hexToRgb(darkHex) };
}

test.describe('Foundation Shell, Privacy Gate & Offline PWA', () => {
  test('enforces strict Cloudflare Pages security headers across routes and static assets', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    for (const route of TOOLS_ROUTES) {
      const response = await page.goto(route);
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

    const requestedPaths: string[] = [];
    page.on('request', (req) => {
      try {
        requestedPaths.push(new URL(req.url()).pathname);
      } catch {
        // Ignore non-URL requests
      }
    });

    await page.addInitScript(() => {
      document.addEventListener(
        'DOMContentLoaded',
        () => {
          const app = document.getElementById('app');
          const main = document.querySelector('main');
          const h1 = document.querySelector('h1');
          if (!app || !main || !h1) return;
          Reflect.set(window, '__ssrMain', main);
          Reflect.set(window, '__ssrH1', h1);
          Reflect.set(window, '__appRemovals', 0);
          new MutationObserver((records) => {
            const prev = Number(Reflect.get(window, '__appRemovals') ?? 0);
            const removed = records.reduce((sum, rec) => sum + rec.removedNodes.length, 0);
            Reflect.set(window, '__appRemovals', prev + removed);
          }).observe(app, { childList: true });
        },
        { once: true },
      );
    });

    await page.goto('/');
    await expect(page).toHaveTitle(getRouteTitle('/'));
    const fontPreload = await page.evaluate(() => {
      const link = document.querySelector<HTMLLinkElement>('link[rel="preload"][as="font"]');
      return link
        ? {
            href: link.getAttribute('href'),
            type: link.getAttribute('type'),
            hasCrossorigin: link.hasAttribute('crossorigin'),
          }
        : null;
    });
    expect(fontPreload?.href).toMatch(/^\/assets\/geist-.*\.woff2$/);
    expect(fontPreload?.type).toBe('font/woff2');
    expect(fontPreload?.hasCrossorigin).toBe(true);
    const metaDescription = await page.evaluate(
      () => document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content ?? null,
    );
    expect(metaDescription).toContain('local-only browser tools');
    expect(metaDescription).toContain('works offline');
    await expect(page.getByRole('heading', { level: 1, name: TOOLS_NAME })).toBeVisible();
    await expect(page.getByRole('status')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Update available/i })).toHaveCount(0);

    // Home index must have zero per-card offline controls
    await expect(page.getByRole('navigation', { name: 'Tools' }).getByRole('button')).toHaveCount(
      0,
    );

    // Renders all canonical Tool Category headings and minimalist command search (zero inline category pills)
    for (const category of TOOL_CATEGORIES) {
      await expect(page.getByRole('heading', { level: 2, name: category.label })).toBeVisible();
    }
    await expect(page.getByRole('tablist')).toHaveCount(0);
    const searchbox = page.getByRole('searchbox', { name: /search tools/i });
    await expect(searchbox).toBeVisible();
    await expect(page.getByText(/Press\s*\//i)).toBeVisible();

    // Lists every registered Tool from @tools/core (grouped by category with concise job-first labels)
    const toolsNav = page.getByRole('navigation', { name: 'Tools' });
    await expect(toolsNav.getByRole('link')).toHaveCount(TOOLS.length);
    for (const tool of TOOLS) {
      await expect(
        toolsNav.getByRole('link', { name: new RegExp(`${tool.route}(?:\\s|$)`) }),
      ).toBeVisible();
    }

    // Pressing / focuses the searchbox cleanly without inserting "/" and hides the Press / cue
    await page.keyboard.press('/');
    await expect(searchbox).toBeFocused();
    await expect(searchbox).toHaveValue('');
    await expect(page.getByText(/Press\s*\//i)).toHaveCount(0);

    // After hydration completes (before any tool hover), verify SSR nodes were reused and zero eager offline/workbench fetches occurred
    const hydrationCheck = await page.evaluate(() => ({
      sameMain: document.querySelector('main') === Reflect.get(window, '__ssrMain'),
      sameH1: document.querySelector('h1') === Reflect.get(window, '__ssrH1'),
      appRemovals: Number(Reflect.get(window, '__appRemovals')),
      scrollbarGutter: getComputedStyle(document.documentElement).scrollbarGutter,
    }));
    expect(hydrationCheck.sameMain).toBe(true);
    expect(hydrationCheck.sameH1).toBe(true);
    expect(hydrationCheck.appRemovals).toBe(0);
    expect(hydrationCheck.scrollbarGutter).toBe('stable');
    expect(requestedPaths.some((p) => p === '/offline-assets.json')).toBe(false);
    expect(requestedPaths.some((p) => /\/assets\/workbench-.*\.css$/i.test(p))).toBe(false);

    // Live filtering narrows matching tools (showing full canonical names) and Escape restores the grouped index
    await searchbox.fill('compress');
    await expect(page.getByRole('link', { name: /PDF Size Compressor/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Image Compress & Convert/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Secret Locker/i })).toHaveCount(0);
    await searchbox.press('Escape');
    await expect(page.getByRole('heading', { level: 2, name: 'PDF' })).toBeVisible();

    // Hovering a tool link prefetches lazy workbench CSS without overriding Shell responsive utilities (e.g. sm:py-6)
    const h1TopBeforePrefetch = await page
      .getByRole('heading', { level: 1, name: TOOLS_NAME })
      .evaluate((el) => el.getBoundingClientRect().top);
    await toolsNav.getByRole('link', { name: /\/pdf(?:\s|$)/ }).hover();
    await page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].some((link) =>
        /\/assets\/workbench-.*\.css$/i.test(link.getAttribute('href') ?? ''),
      ),
    );
    const h1TopAfterPrefetch = await page
      .getByRole('heading', { level: 1, name: TOOLS_NAME })
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(h1TopAfterPrefetch).toBe(h1TopBeforePrefetch);

    // Navigate to /about via quiet footer cue
    await page.getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page).toHaveTitle(getRouteTitle('/about'));
    await expect(
      page.getByRole('heading', { level: 1, name: `About ${TOOLS_NAME}` }),
    ).toBeVisible();
    const escapedToolsName = TOOLS_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    await expect(
      page.getByRole('link', { name: new RegExp(`← ${escapedToolsName}`, 'i') }),
    ).toHaveCount(0);

    // Three Transparency Sheet sections only (no permanent fourth section)
    await expect(page.getByRole('article').getByRole('region')).toHaveCount(3);
    await expect(page.getByRole('heading', { level: 2, name: "How it's private" })).toBeVisible();
    await expect(page.getByText(/DevTools Network tab/i)).toBeVisible();
    await expect(page.getByText(/Airplane Mode/i)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Open source' })).toBeVisible();
    await expect(page.getByRole('link', { name: /View repository on GitHub/i })).toHaveAttribute(
      'href',
      TOOLS_REPO_URL,
    );
    await expect(page.getByRole('heading', { level: 2, name: 'Support' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Sponsor on GitHub/i })).toHaveAttribute(
      'href',
      TOOLS_SPONSORS_URL,
    );

    await expect(page.getByRole('link', { name: 'Browse all tools' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Browse all tools' })).toHaveAttribute('href', '/');

    // Primary Shell button uses crisp desktop height (<= 36px) on desktop viewport
    const desktopWarmupBox = await page
      .getByRole('button', { name: /download all tools for offline use/i })
      .boundingBox();
    expect(desktopWarmupBox).not.toBeNull();
    expect(desktopWarmupBox?.height).toBeLessThanOrEqual(36);

    // Install button is hidden unless beforeinstallprompt fires
    const installButton = page.getByRole('button', { name: `Install ${TOOLS_NAME}` });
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
    await lightPage.goto('/');

    const expectedCanvas = readCanvasRgbFromTokens();
    const lightBg = await lightPage.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(lightBg).toBe(expectedCanvas.light);

    // Check touch target sizes >= 44px on mobile (footer link, search input, and clear button)
    const aboutBox = await lightPage.getByRole('link', { name: 'About' }).boundingBox();
    expect(aboutBox).not.toBeNull();
    expect(aboutBox?.height).toBeGreaterThanOrEqual(44);
    expect(aboutBox?.width).toBeGreaterThanOrEqual(44);

    const mobileSearch = lightPage.getByRole('searchbox', { name: /search tools/i });
    const mobileSearchBox = await mobileSearch.boundingBox();
    expect(mobileSearchBox).not.toBeNull();
    expect(mobileSearchBox?.height).toBeGreaterThanOrEqual(44);

    await mobileSearch.fill('pdf');
    const clearButton = lightPage.getByRole('button', { name: /clear search/i });
    const clearBox = await clearButton.boundingBox();
    expect(clearBox).not.toBeNull();
    expect(clearBox?.height).toBeGreaterThanOrEqual(44);
    expect(clearBox?.width).toBeGreaterThanOrEqual(44);
    await clearButton.click();
    await expect(mobileSearch).toBeFocused();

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
    await darkPage.goto('/about');

    const darkBg = await darkPage.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(darkBg).toBe(expectedCanvas.dark);

    const mobileWarmupBox = await darkPage
      .getByRole('button', { name: /download all tools for offline use/i })
      .boundingBox();
    expect(mobileWarmupBox).not.toBeNull();
    expect(mobileWarmupBox?.height).toBeGreaterThanOrEqual(44);

    const repoLink = darkPage.getByRole('link', { name: /View repository on GitHub/i });
    const repoLinkBox = await repoLink.boundingBox();
    expect(repoLinkBox).not.toBeNull();
    expect(repoLinkBox?.height).toBeGreaterThanOrEqual(44);
    expect(repoLinkBox?.width).toBeGreaterThanOrEqual(44);

    const transitionDuration = await repoLink.evaluate((el) =>
      parseFloat(getComputedStyle(el).transitionDuration),
    );
    expect(transitionDuration).toBeLessThanOrEqual(0.001);

    await assertZeroStorageAndNoInlineScripts(darkPage, darkRecord);
    await darkCtx.close();
  });

  test('registers Service Worker, shows Offline ready when offline, and navigates / <-> /about in Airplane Mode', async ({
    context,
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.goto('/');

    // Wait for Service Worker registration & activation
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) {
        throw new Error('Service Worker did not become active');
      }
    });

    // Reload once so the activated SW cleanly controls the document across both Chromium & WebKit
    await page.reload();
    const hasController = await page.evaluate(() => navigator.serviceWorker.controller !== null);
    expect(hasController).toBe(true);

    // Online and up-to-date: status pill must remain hidden
    const offlinePill = page.getByRole('status');
    await expect(offlinePill).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Update available/i })).toHaveCount(0);
    const mainTopBeforeOffline = await page
      .getByRole('main')
      .evaluate((el) => el.getBoundingClientRect().top);

    // Switch to Airplane Mode (offline)
    await setOfflineMode(context, page, true);

    await expect(offlinePill).toBeVisible();
    await expect(offlinePill).toContainText('Offline ready');
    const mainTopAfterOffline = await page
      .getByRole('main')
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(mainTopAfterOffline).toBe(mainTopBeforeOffline);
    const pillBox = await offlinePill.boundingBox();
    expect(pillBox).not.toBeNull();
    expect(pillBox?.height).toBeLessThanOrEqual(32);

    // Client-side SPA navigation / -> /about while offline
    await page.getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(
      page.getByRole('heading', { level: 1, name: `About ${TOOLS_NAME}` }),
    ).toBeVisible();

    // Full document navigation (hard reload) on /about while offline, served by Service Worker Cache Storage
    await page.reload();
    await expect(
      page.getByRole('heading', { level: 1, name: `About ${TOOLS_NAME}` }),
    ).toBeVisible();

    // Direct navigation back to / while offline, served by Service Worker Cache Storage
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: TOOLS_NAME })).toBeVisible();

    // Restore online status
    await setOfflineMode(context, page, false);
    await expect(offlinePill).toHaveCount(0);

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('serves 404 page, robots.txt, sitemap.xml, and per-route canonical + Open Graph metadata', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    const robotsResp = await page.request.get('/robots.txt');
    expect(robotsResp.status()).toBe(200);
    const robotsText = await robotsResp.text();
    expect(robotsText).toContain('Allow: /');
    expect(robotsText).toContain(`Sitemap: ${TOOLS_ORIGIN}/sitemap.xml`);

    const sitemapResp = await page.request.get('/sitemap.xml');
    expect(sitemapResp.status()).toBe(200);
    const sitemapText = await sitemapResp.text();
    for (const route of TOOLS_ROUTES) {
      const expectedLoc = route === '/' ? `${TOOLS_ORIGIN}/` : `${TOOLS_ORIGIN}${route}`;
      expect(sitemapText).toMatch(
        new RegExp(
          `<loc>${expectedLoc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</loc><lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod>`,
        ),
      );
    }
    expect(sitemapText).not.toContain('/404');

    // Pre-rendered Tool HTML emits summary copy and zero-script WebApplication Microdata
    const lockHtmlResp = await page.request.get('/lock');
    expect(lockHtmlResp.status()).toBe(200);
    const lockHtml = await lockHtmlResp.text();
    expect(lockHtml).toContain('itemtype="https://schema.org/WebApplication"');
    expect(lockHtml).toContain(`<link itemprop="url" href="${TOOLS_ORIGIN}/lock">`);
    expect(lockHtml).toContain('itemprop="applicationCategory" content="UtilitiesApplication"');
    expect(lockHtml).toContain('id="tool-summary"');
    expect(lockHtml).toContain('Encrypt text into #fragment links or lock .enc files');

    // Tool route emits unique per-Tool meta description, canonical URL, and OG image
    await page.goto('/lock');
    const lockMeta = await page.evaluate(() => ({
      description: document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content,
      canonical: document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href,
      ogImage: document.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content,
      ogTitle: document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content,
    }));
    expect(lockMeta.description).toContain('Encrypt text');
    expect(lockMeta.canonical).toBe(`${TOOLS_ORIGIN}/lock`);
    expect(lockMeta.ogImage).toBe(`${TOOLS_ORIGIN}/og-image.png`);
    expect(lockMeta.ogTitle).toBe(getRouteTitle('/lock'));

    // Unknown route serves HTTP 404 with monochrome Not Found page and noindex
    const notFoundResp = await page.goto('/does-not-exist-check');
    expect(notFoundResp?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Browse all tools' })).toBeVisible();
    const robotsMeta = await page.evaluate(
      () => document.querySelector<HTMLMetaElement>('meta[name="robots"]')?.content ?? null,
    );
    expect(robotsMeta).toBe('noindex');

    await assertZeroStorageAndNoInlineScripts(page, record, { allowExpectedNotFoundError: true });
  });

  test('scrolls to top on forward navigation from scrolled / to a tool and preserves zero storage', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: TOOLS_NAME })).toBeVisible();

    const scrolledY = await page.evaluate(() => {
      window.scrollTo(0, 320);
      return window.scrollY;
    });
    expect(scrolledY).toBeGreaterThan(200);

    await page.getByRole('link', { name: /\/resume(?:\s|$)/ }).click();
    await expect(page).toHaveURL(/\/resume$/);
    await expect(
      page.getByRole('heading', { level: 1, name: /Resume \/ CV Builder/i }),
    ).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    await assertZeroStorageAndNoInlineScripts(page, record);
  });

  test('hydrates a direct-loaded Tool route without DOM removals and isolates sibling Tool navigation', async ({
    page,
    baseURL,
  }) => {
    const baseOrigin = requireBaseOrigin(baseURL);
    const record = await attachPrivacyMonitors(page, baseOrigin);

    await page.addInitScript(() => {
      document.addEventListener(
        'DOMContentLoaded',
        () => {
          const app = document.getElementById('app');
          const main = document.querySelector('main');
          if (!app || !main) return;
          Reflect.set(window, '__ssrToolMain', main);
          Reflect.set(window, '__toolAppRemovals', 0);
          new MutationObserver((records) => {
            const prev = Number(Reflect.get(window, '__toolAppRemovals') ?? 0);
            const removed = records.reduce((sum, rec) => sum + rec.removedNodes.length, 0);
            Reflect.set(window, '__toolAppRemovals', prev + removed);
          }).observe(app, { childList: true });
        },
        { once: true },
      );
    });

    await page.goto('/pdf');
    await expect(page).toHaveTitle(getRouteTitle('/pdf'));
    await expect(
      page.getByRole('heading', { level: 1, name: /PDF Organizer & Redactor/i }),
    ).toBeVisible();

    const hydration = await page.evaluate(() => ({
      sameMain: document.querySelector('main') === Reflect.get(window, '__ssrToolMain'),
      appRemovals: Number(Reflect.get(window, '__toolAppRemovals')),
    }));
    expect(hydration.sameMain).toBe(true);
    expect(hydration.appRemovals).toBe(0);

    // Navigate /pdf -> /about -> / -> /lock -> back to /pdf and confirm clean Tool isolation
    await page.getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await page.getByRole('link', { name: 'Browse all tools' }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.getByRole('link', { name: /\/lock(?:\s|$)/ }).click();
    await expect(page).toHaveURL(/\/lock$/);
    await expect(page.getByRole('heading', { level: 1, name: /Secret Locker/i })).toBeVisible();
    await expect(page.getByText(/Merge, reorder, split/i)).toHaveCount(0);

    await page.goBack();
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(/\/pdf$/);
    await expect(
      page.getByRole('heading', { level: 1, name: /PDF Organizer & Redactor/i }),
    ).toBeVisible();
    await expect(page.getByText(/Encrypt text into #fragment links/i)).toHaveCount(0);

    await assertZeroStorageAndNoInlineScripts(page, record);
  });
});
