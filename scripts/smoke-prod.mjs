import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { SUITE_ORIGIN, SUITE_ROUTES } from '../packages/core/src/index.ts';
import {
  IMMUTABLE_ASSET_CACHE_CONTROL,
  REQUIRED_CSP_DIRECTIVES,
  REQUIRED_SECURITY_HEADERS,
} from './headers.mjs';

function parseOriginArg(argv) {
  const idx = argv.indexOf('--origin');
  const raw =
    idx >= 0 && argv[idx + 1] ? argv[idx + 1] : (process.env.SMOKE_ORIGIN ?? SUITE_ORIGIN);
  return raw.replace(/\/+$/, '');
}

function parseRetriesArg(argv) {
  const idx = argv.indexOf('--retries');
  if (idx >= 0 && argv[idx + 1]) {
    const parsed = Number.parseInt(argv[idx + 1], 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return 2;
}

const RETRY_DELAY_MS = 5000;

function assertSecurityHeaders(headers, label, errors) {
  const csp = headers.get('content-security-policy') ?? '';
  for (const directive of REQUIRED_CSP_DIRECTIVES) {
    if (!csp.includes(directive)) {
      errors.push(`${label}: missing CSP directive "${directive}"`);
    }
  }
  for (const [name, expected] of Object.entries(REQUIRED_SECURITY_HEADERS)) {
    const actual = headers.get(name);
    if (actual !== expected) {
      errors.push(`${label}: expected header ${name}="${expected}", got "${actual ?? 'missing'}"`);
    }
  }
}

async function runSmoke(origin) {
  const errors = [];
  const notes = [];
  let stylesheetPath = null;

  console.log(`Running live production smoke check against ${origin} ...`);

  for (const route of SUITE_ROUTES) {
    const url = `${origin}${route}`;
    const res = await fetch(url, { redirect: 'manual' });
    if (res.status !== 200) {
      errors.push(`${route}: expected HTTP 200, got ${res.status}`);
      continue;
    }

    assertSecurityHeaders(res.headers, route, errors);

    const cacheControl = res.headers.get('cache-control');
    if (cacheControl !== 'no-cache') {
      errors.push(
        `${route}: expected Cache-Control="no-cache", got "${cacheControl ?? 'missing'}"`,
      );
    }

    if (route === '/') {
      const nel = res.headers.get('nel');
      const reportTo = res.headers.get('report-to');
      if (nel || reportTo) {
        notes.push(
          `Info: Cloudflare NEL headers present on / (${[nel ? 'nel' : '', reportTo ? 'report-to' : ''].filter(Boolean).join(', ')}).`,
        );
      } else {
        notes.push('Info: Cloudflare NEL headers (nel / report-to) are absent on /.');
      }
    }

    const html = await res.text();
    const scriptTags = html.match(/<script\b[^>]*>/gi) ?? [];
    for (const tag of scriptTags) {
      if (!/\bsrc\s*=/i.test(tag)) {
        errors.push(`${route}: inline <script> detected: ${tag}`);
      }
    }
    if (/<style\b/i.test(html)) {
      errors.push(`${route}: inline <style> detected`);
    }
    if (!/<link\s+rel="canonical"\s+href="/i.test(html)) {
      errors.push(`${route}: missing <link rel="canonical">`);
    }
    if (!/<meta\s+property="og:image"\s+content="/i.test(html)) {
      errors.push(`${route}: missing og:image metadata`);
    }

    if (!stylesheetPath) {
      const match = /<link\s+rel="stylesheet"[^>]*href="(\/assets\/[^"]+)"/i.exec(html);
      if (match?.[1]) {
        stylesheetPath = match[1];
      }
    }
  }

  // Check immutable /assets/* caching
  if (!stylesheetPath) {
    errors.push('Could not locate a /assets/*.css stylesheet link on rendered pages.');
  } else {
    const assetRes = await fetch(`${origin}${stylesheetPath}`, { redirect: 'manual' });
    if (assetRes.status !== 200) {
      errors.push(`${stylesheetPath}: expected HTTP 200, got ${assetRes.status}`);
    } else if (assetRes.headers.get('cache-control') !== IMMUTABLE_ASSET_CACHE_CONTROL) {
      errors.push(
        `${stylesheetPath}: expected immutable Cache-Control, got "${assetRes.headers.get('cache-control') ?? 'missing'}"`,
      );
    }
  }

  // Check robots.txt
  const robotsRes = await fetch(`${origin}/robots.txt`, { redirect: 'manual' });
  if (robotsRes.status !== 200) {
    errors.push(`/robots.txt: expected HTTP 200, got ${robotsRes.status}`);
  } else {
    const robots = await robotsRes.text();
    if (!robots.includes(`Sitemap: ${SUITE_ORIGIN}/sitemap.xml`)) {
      errors.push(`/robots.txt: missing expected Sitemap directive`);
    }
  }

  // Check sitemap.xml
  const sitemapRes = await fetch(`${origin}/sitemap.xml`, { redirect: 'manual' });
  if (sitemapRes.status !== 200) {
    errors.push(`/sitemap.xml: expected HTTP 200, got ${sitemapRes.status}`);
  } else {
    const sitemap = await sitemapRes.text();
    for (const route of SUITE_ROUTES) {
      const loc = route === '/' ? `${SUITE_ORIGIN}/` : `${SUITE_ORIGIN}${route}`;
      if (!sitemap.includes(`<loc>${loc}</loc>`)) {
        errors.push(`/sitemap.xml: missing <loc>${loc}</loc>`);
      }
    }
  }

  // Check og-image.png and offline-assets.json
  const ogRes = await fetch(`${origin}/og-image.png`, { redirect: 'manual' });
  if (ogRes.status !== 200 || !(ogRes.headers.get('content-type') ?? '').startsWith('image/png')) {
    errors.push(
      `/og-image.png: expected HTTP 200 image/png, got ${ogRes.status} (${ogRes.headers.get('content-type') ?? 'missing'})`,
    );
  }

  const offlineRes = await fetch(`${origin}/offline-assets.json`, { redirect: 'manual' });
  if (offlineRes.status !== 200) {
    errors.push(`/offline-assets.json: expected HTTP 200, got ${offlineRes.status}`);
  } else {
    const manifest = await offlineRes.json();
    if (!manifest?.standard?.routes?.length) {
      errors.push('/offline-assets.json: missing standard routes list');
    }
  }

  // Check 404 handling
  const notFoundRes = await fetch(`${origin}/__smoke-404-check__`, { redirect: 'manual' });
  if (notFoundRes.status !== 404) {
    errors.push(`/__smoke-404-check__: expected HTTP 404, got ${notFoundRes.status}`);
  } else {
    assertSecurityHeaders(notFoundRes.headers, '/404', errors);
    const body = await notFoundRes.text();
    if (!body.includes('Page not found') || !body.includes('name="robots" content="noindex"')) {
      errors.push('/__smoke-404-check__: missing expected 404.html content or noindex meta tag');
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors, notes };
  }

  return { ok: true, errors: [], notes };
}

async function runSmokeWithRetries(origin, maxRetries) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const result = await runSmoke(origin);
    for (const note of result.notes) {
      console.log(`  ${note}`);
    }
    if (result.ok) {
      console.log(
        `Production smoke check PASSED (${SUITE_ROUTES.length} routes, 404, robots.txt, sitemap.xml, og-image.png, offline-assets.json, security headers).`,
      );
      return;
    }
    if (attempt < maxRetries) {
      console.log(
        `  Retrying in ${RETRY_DELAY_MS / 1000}s (attempt ${attempt + 1}/${maxRetries} after ${result.errors.length} transient issue${result.errors.length === 1 ? '' : 's'})...`,
      );
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      continue;
    }
    console.error(
      `\nProduction smoke check FAILED (${result.errors.length} issue${result.errors.length === 1 ? '' : 's'}):`,
    );
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  const args = process.argv.slice(2);
  await runSmokeWithRetries(parseOriginArg(args), parseRetriesArg(args));
}
