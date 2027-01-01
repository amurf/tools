import { describe, expect, it } from 'vite-plus/test';
import {
  ABOUT_DESC,
  HOME_DESC,
  buildSitemapXml,
  getRouteSourcePaths,
  injectRouteHeadMeta,
  replaceHtmlTitle,
} from './seo-meta.mjs';

const BASE_HTML =
  '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Old</title><meta name="description" content="Old"></head><body><div id="app"></div></body></html>';

const SAMPLE_TOOLS = [
  { id: 'pdf', route: '/pdf', name: 'PDF Organizer & Redactor' },
  { id: 'lock', route: '/lock', name: 'Secret Locker' },
] as const;

const SAMPLE_COPY = {
  pdf: { summary: 'Merge, reorder, split, strip metadata, and permanently redact' },
  lock: { summary: 'Encrypt text into #fragment links or lock .enc files' },
} as const;

describe('seo-meta SSG head & sitemap helpers', () => {
  it('injects WebSite Microdata, canonical URL, and expanded description for /', () => {
    const out = injectRouteHeadMeta(BASE_HTML, {
      route: '/',
      title: 'amrf/Tools · Private, local-only browser tools',
      origin: 'https://tools.amrf.dev',
      siteName: 'amrf/Tools',
      tools: SAMPLE_TOOLS,
      toolCopy: SAMPLE_COPY,
      fontHref: '/assets/geist-test.woff2',
    });

    expect(out).toContain('<html lang="en" itemscope itemtype="https://schema.org/WebSite">');
    expect(out).toContain('<title>amrf/Tools · Private, local-only browser tools</title>');
    expect(out).toContain(`<meta name="description" content="${HOME_DESC}">`);
    expect(out).toContain('<link rel="canonical" href="https://tools.amrf.dev/">');
    expect(out).toContain('<link itemprop="url" href="https://tools.amrf.dev/">');
    expect(out).toContain('<meta itemprop="name" content="amrf/Tools">');
    expect(out).toContain(
      '<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/geist-test.woff2">',
    );
    expect(out).not.toContain('content="Old"');
  });

  it('injects WebApplication Microdata and enriched description for Tool routes', () => {
    const out = injectRouteHeadMeta(BASE_HTML, {
      route: '/pdf',
      title: 'PDF Organizer & Redactor — Free Local Tool · amrf/Tools',
      origin: 'https://tools.amrf.dev',
      siteName: 'amrf/Tools',
      tools: SAMPLE_TOOLS,
      toolCopy: SAMPLE_COPY,
    });

    expect(out).toContain(
      '<html lang="en" itemscope itemtype="https://schema.org/WebApplication">',
    );
    expect(out).toContain(
      '<title>PDF Organizer &amp; Redactor — Free Local Tool · amrf/Tools</title>',
    );
    expect(out).toContain('<link itemprop="url" href="https://tools.amrf.dev/pdf">');
    expect(out).toContain('<meta itemprop="name" content="PDF Organizer &amp; Redactor">');
    expect(out).toContain('<meta itemprop="applicationCategory" content="UtilitiesApplication">');
    expect(out).toContain('<meta itemprop="operatingSystem" content="Any">');
    expect(out).toContain('<meta itemprop="isAccessibleForFree" content="true">');
    expect(out).toContain('Free, private, works offline');
  });

  it('injects ABOUT_DESC on /about and noindex without canonical on /404', () => {
    const about = injectRouteHeadMeta(BASE_HTML, {
      route: '/about',
      title: 'About · amrf/Tools',
      origin: 'https://tools.amrf.dev',
      siteName: 'amrf/Tools',
      tools: SAMPLE_TOOLS,
      toolCopy: SAMPLE_COPY,
    });
    expect(about).toContain(`<meta name="description" content="${ABOUT_DESC}">`);
    expect(about).not.toContain('itemscope');

    const notFound = injectRouteHeadMeta(BASE_HTML, {
      route: '/404',
      title: 'Page not found · amrf/Tools',
      origin: 'https://tools.amrf.dev',
      siteName: 'amrf/Tools',
      tools: SAMPLE_TOOLS,
      toolCopy: SAMPLE_COPY,
    });
    expect(notFound).toContain('<meta name="robots" content="noindex">');
    expect(notFound).not.toContain('rel="canonical"');
    expect(notFound).not.toContain('property="og:url"');
    expect(notFound).not.toContain('itemscope');
  });

  it('fails loudly when required HTML landmarks (<title>, <html>, </head>) are missing', () => {
    expect(() => replaceHtmlTitle('<html><head></head></html>', 'Title')).toThrow(
      /Expected <title>/,
    );
    expect(() =>
      injectRouteHeadMeta('<head><title>x</title></head>', {
        route: '/',
        title: 'Home',
        origin: 'https://tools.amrf.dev',
        siteName: 'amrf/Tools',
        tools: SAMPLE_TOOLS,
        toolCopy: SAMPLE_COPY,
      }),
    ).toThrow(/Expected <html>/);
    expect(() =>
      injectRouteHeadMeta('<html lang="en"><title>x</title>', {
        route: '/about',
        title: 'About',
        origin: 'https://tools.amrf.dev',
        siteName: 'amrf/Tools',
        tools: SAMPLE_TOOLS,
        toolCopy: SAMPLE_COPY,
      }),
    ).toThrow(/Expected <\/head>/);
  });

  it('builds deterministic sitemap.xml with per-route lastmod and omits missing dates', () => {
    const dates: Record<string, string | null> = {
      '/': '2026-12-31',
      '/about': '2026-12-20',
      '/pdf': null,
    };
    const xml = buildSitemapXml({
      routes: ['/', '/about', '/pdf'],
      origin: 'https://tools.amrf.dev',
      getLastMod: (route) => dates[route] ?? null,
    });

    expect(xml).toContain(
      '  <url><loc>https://tools.amrf.dev/</loc><lastmod>2026-12-31</lastmod></url>',
    );
    expect(xml).toContain(
      '  <url><loc>https://tools.amrf.dev/about</loc><lastmod>2026-12-20</lastmod></url>',
    );
    expect(xml).toContain('  <url><loc>https://tools.amrf.dev/pdf</loc></url>');
  });

  it('maps routes to git source paths for per-route lastmod lookup', () => {
    expect(getRouteSourcePaths('/', { '/pdf': 'pdf' })).toEqual([
      'apps/web/src/pages/IndexPage.vue',
      'apps/web/src/index-copy.ts',
      'packages/core/src/tools.ts',
    ]);
    expect(getRouteSourcePaths('/about', { '/pdf': 'pdf' })).toEqual([
      'apps/web/src/pages/AboutPage.vue',
    ]);
    expect(getRouteSourcePaths('/lock', { '/lock': 'secret-locker' })).toEqual([
      'packages/tools/secret-locker',
    ]);
    expect(getRouteSourcePaths('/unknown', {})).toEqual([]);
  });
});
