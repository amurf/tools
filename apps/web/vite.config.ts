/// <reference types="vite-ssg" />
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import {
  HEAVY_ASSET_CACHE_NAME,
  TOOLS,
  TOOLS_NAME,
  TOOLS_ORIGIN,
  TOOLS_ROUTES,
  TOOLS_TAGLINE,
  TOOL_PAGES_CACHE_NAME,
  getRouteTitle,
} from '@tools/core';
import { liftResponsiveUtilityLayers } from '../../scripts/css-cascade-layers.mjs';
import {
  extractDistGraphFromBundle,
  readDistGraph,
  writeDistGraph,
  type DistGraph,
} from '../../scripts/dist-graph.mjs';
import { readHeavyAssetsManifest } from '../../scripts/fetch-heavy-assets.mjs';
import { buildTwoTierOfflineManifest } from '../../scripts/offline-manifest.mjs';
import { TOOL_COPY } from './src/index-copy.ts';
import { TOOL_PACKAGE_BY_ID } from './src/tool-packages.ts';

const unheadNoopPath = path.resolve(import.meta.dirname, 'src/unhead-noop.ts');
const distDir = path.resolve(import.meta.dirname, 'dist');
const distGraphPath = path.resolve(import.meta.dirname, '.cache/dist-graph.json');
let capturedDistGraph: DistGraph | null = null;
const TOOL_PACKAGES_BY_ROUTE: Readonly<Record<string, string>> = Object.fromEntries(
  TOOLS.map((tool) => [tool.route, TOOL_PACKAGE_BY_ID[tool.id]]),
);
const TOOL_ROUTES = TOOLS.map((tool) => tool.route);
// Non-zero match index in full URL ensures Workbox RegExpRoute restricts matching to sameOrigin.
const TOOL_ROUTES_REGEX = new RegExp(
  `://[^/]+(?:${TOOL_ROUTES.map((route) => route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})/?(?:[?#]|$)`,
);

function normalizeId(id: string): string {
  return id.replace(/\\/g, '/');
}

function writeOfflineAssetsManifest(): void {
  const assetsDir = path.join(distDir, 'assets');
  if (!existsSync(assetsDir)) return;
  const heavyAssetsManifest = readHeavyAssetsManifest();
  const distGraph = capturedDistGraph ?? readDistGraph(distGraphPath);
  const manifest = buildTwoTierOfflineManifest({
    distDir,
    tools: TOOLS,
    heavyAssetsManifest,
    distGraph,
  });
  writeFileSync(path.join(distDir, 'offline-assets.json'), JSON.stringify(manifest));
}

const HTML_TITLE_RE = /<title>[\s\S]*?<\/title>/;
const HTML_META_DESCRIPTION_RE = /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i;
const ABOUT_DESCRIPTION =
  'How amrf/Tools runs 100% locally in your browser with zero accounts, zero analytics, strict CSP, and MIT open-source code.';
const OG_IMAGE_URL = `${TOOLS_ORIGIN}/og-image.png`;

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function replaceHtmlTitle(html: string, title: string): string {
  if (!HTML_TITLE_RE.test(html)) {
    throw new Error(`Expected <title> element when setting route title "${title}"`);
  }
  const safeTitle = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return html.replace(HTML_TITLE_RE, () => `<title>${safeTitle}</title>`);
}

function getRouteMeta(route: string): {
  readonly title: string;
  readonly description: string;
  readonly canonicalUrl: string | null;
  readonly noIndex: boolean;
} {
  const title = getRouteTitle(route);
  if (route === '/404') {
    return {
      title,
      description: TOOLS_TAGLINE,
      canonicalUrl: null,
      noIndex: true,
    };
  }
  if (route === '/') {
    return {
      title,
      description: TOOLS_TAGLINE,
      canonicalUrl: `${TOOLS_ORIGIN}/`,
      noIndex: false,
    };
  }
  if (route === '/about') {
    return {
      title,
      description: ABOUT_DESCRIPTION,
      canonicalUrl: `${TOOLS_ORIGIN}/about`,
      noIndex: false,
    };
  }
  const tool = TOOLS.find((entry) => entry.route === route);
  return {
    title,
    description: tool
      ? `${TOOL_COPY[tool.id].summary} Runs 100% locally in your browser.`
      : TOOLS_TAGLINE,
    canonicalUrl: `${TOOLS_ORIGIN}${route}`,
    noIndex: false,
  };
}

let cachedShellFontHref: string | null = null;

function resolveShellFontHref(): string | null {
  if (cachedShellFontHref !== null) return cachedShellFontHref;
  const assetsDir = path.join(distDir, 'assets');
  if (!existsSync(assetsDir)) return null;
  const fontFile = readdirSync(assetsDir).find((file) => /^geist-.*\.woff2$/i.test(file));
  if (!fontFile) return null;
  cachedShellFontHref = `/assets/${fontFile}`;
  return cachedShellFontHref;
}

function injectRouteHeadMeta(html: string, route: string): string {
  const meta = getRouteMeta(route);
  const fontHref = resolveShellFontHref();
  const safeTitle = escapeHtmlAttr(meta.title);
  const safeDesc = escapeHtmlAttr(meta.description);
  const safeSiteName = escapeHtmlAttr(TOOLS_NAME);
  const safeOgImage = escapeHtmlAttr(OG_IMAGE_URL);

  const tags = [
    fontHref
      ? `<link rel="preload" as="font" type="font/woff2" crossorigin href="${escapeHtmlAttr(fontHref)}">`
      : '',
    `<meta name="description" content="${safeDesc}">`,
    meta.noIndex
      ? `<meta name="robots" content="noindex">`
      : meta.canonicalUrl
        ? `<link rel="canonical" href="${escapeHtmlAttr(meta.canonicalUrl)}">`
        : '',
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${safeSiteName}">`,
    `<meta property="og:title" content="${safeTitle}">`,
    `<meta property="og:description" content="${safeDesc}">`,
    meta.canonicalUrl
      ? `<meta property="og:url" content="${escapeHtmlAttr(meta.canonicalUrl)}">`
      : '',
    `<meta property="og:image" content="${safeOgImage}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${safeTitle}">`,
    `<meta name="twitter:description" content="${safeDesc}">`,
    `<meta name="twitter:image" content="${safeOgImage}">`,
  ]
    .filter(Boolean)
    .join('');

  const withTitle = replaceHtmlTitle(html, meta.title).replace(HTML_META_DESCRIPTION_RE, '');
  if (!withTitle.includes('</head>')) {
    throw new Error(`Expected </head> element when injecting metadata for "${route}"`);
  }
  return withTitle.replace('</head>', () => `${tags}</head>`);
}

function writeSitemapXml(): void {
  if (!existsSync(distDir)) return;
  const urls = TOOLS_ROUTES.map((route) => {
    const loc = route === '/' ? `${TOOLS_ORIGIN}/` : `${TOOLS_ORIGIN}${route}`;
    return `  <url><loc>${loc}</loc></url>`;
  }).join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  writeFileSync(path.join(distDir, 'sitemap.xml'), xml);
}

function toolsSplitCssLayersPlugin(): Plugin {
  return {
    name: 'tools-split-css-layers',
    enforce: 'post',
    transform(code, id) {
      const cleanId = normalizeId(id).split('?', 1)[0] ?? '';
      if (!cleanId.endsWith('/app.css') && !cleanId.endsWith('/workbench.css')) {
        return null;
      }
      const next = liftResponsiveUtilityLayers(code);
      return next === code ? null : { code: next, map: null };
    },
    generateBundle(_options, bundle) {
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type !== 'asset' || !fileName.endsWith('.css')) continue;
        if (typeof item.source !== 'string') continue;
        item.source = liftResponsiveUtilityLayers(item.source);
      }
    },
  };
}

function toolsHtmlMetadataPlugin(): Plugin {
  return {
    name: 'tools-html-metadata',
    transformIndexHtml(html) {
      return {
        html: replaceHtmlTitle(html, TOOLS_NAME),
        tags: [
          {
            tag: 'meta',
            attrs: { name: 'description', content: TOOLS_TAGLINE },
            injectTo: 'head',
          },
        ],
      };
    },
  };
}

/**
 * Emits two-tier `dist/offline-assets.json` separating Standard Tools (<= 2 MB raw
 * combined binary/model assets) from opt-in Heavy Assets (> 2 MB raw per Tool)
 * so `/about` keeps default offline warm-up lean while exposing exact MB totals.
 */
function toolsOfflineManifestPlugin(): Plugin {
  let isSsrBuild = false;
  return {
    name: 'tools-offline-manifest',
    apply: 'build',
    configResolved(resolvedConfig) {
      isSsrBuild = Boolean(resolvedConfig.build.ssr);
    },
    generateBundle(_options, bundle) {
      // Only capture the client bundle (skip vite-ssg's temporary SSR server bundle).
      if (isSsrBuild) return;
      const hasClientAssets = Object.keys(bundle).some((key) => key.startsWith('assets/'));
      if (!hasClientAssets) return;
      capturedDistGraph = extractDistGraphFromBundle(bundle, {
        toolPackagesByRoute: TOOL_PACKAGES_BY_ROUTE,
      });
      writeDistGraph(distGraphPath, capturedDistGraph);
    },
    closeBundle() {
      if (isSsrBuild || process.env.TOOLS_SKIP_PWA === '1') return;
      // During vite-ssg builds, `ssgOptions.onFinished()` emits the final manifest after HTML pages render.
      if (existsSync(path.join(distDir, 'index.html'))) {
        writeOfflineAssetsManifest();
      }
    },
  };
}

const EXCLUDED_UI_MODULES_RE =
  /\/packages\/ui\/src\/(?:components\/(?:ShellLayout|QuietFooter|StatusPill|ToolLazyLoader|DiagnosticsBanner|HeavyAssetCue)\.vue|composables\/useHeavyAssets\.ts|styles\/|index\.ts)/;
const EXCLUDED_CORE_MODULES_RE =
  /\/packages\/core\/src\/(?:tools|tool-categories|diagnostics|heavy-assets|bytes|keyboard|index)\.ts/;

function isWorkbenchUiModule(rawId: string): boolean {
  const id = normalizeId(rawId).split('?', 1)[0] ?? '';
  if (id.includes('/packages/ui/src/')) {
    return !EXCLUDED_UI_MODULES_RE.test(id);
  }
  if (id.includes('/packages/core/src/')) {
    return !EXCLUDED_CORE_MODULES_RE.test(id);
  }
  return false;
}

export default defineConfig({
  define: {
    __VUE_OPTIONS_API__: false,
    __VUE_PROD_DEVTOOLS__: false,
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
  },
  optimizeDeps: {
    include: ['tesseract.js-core/tesseract-core-lstm.js'],
  },
  resolve: {
    alias: {
      '@unhead/vue/client': unheadNoopPath,
      '@unhead/vue/server': unheadNoopPath,
    },
  },
  plugins: [
    vue(),
    tailwindcss(),
    toolsSplitCssLayersPlugin(),
    toolsHtmlMetadataPlugin(),
    toolsOfflineManifestPlugin(),
    ...(process.env.TOOLS_SKIP_PWA === '1'
      ? []
      : [
          VitePWA({
            registerType: 'prompt',
            injectRegister: false,
            manifest: {
              name: TOOLS_NAME,
              short_name: TOOLS_NAME,
              description: TOOLS_TAGLINE,
              start_url: '/',
              scope: '/',
              display: 'standalone',
              background_color: '#fafafa',
              theme_color: '#18181b',
              icons: [
                {
                  src: '/pwa-192.png',
                  sizes: '192x192',
                  type: 'image/png',
                },
                {
                  src: '/pwa-512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'any maskable',
                },
              ],
            },
            workbox: {
              globPatterns: [
                '{index,about}.html',
                'favicon.svg',
                'assets/{app,IndexPage,AboutPage,DiagnosticsBanner,toolRoute,keyboard,geist}*.{js,css,woff2}',
              ],
              globIgnores: [
                '**/tool-*.js',
                '**/tool-*.css',
                '**/engine-*.js',
                '**/ui-workbench-*.js',
                '**/*.wasm',
                '**/*.onnx',
                '**/*.traineddata',
                '**/*.ort',
                '**/*.bin',
                '**/*.gz',
                'offline-assets.json',
              ],
              navigateFallback: null,
              cleanupOutdatedCaches: true,
              runtimeCaching: [
                {
                  urlPattern: ({ url, sameOrigin }) =>
                    sameOrigin && url.pathname.startsWith('/assets/'),
                  handler: 'CacheFirst',
                  options: {
                    cacheName: HEAVY_ASSET_CACHE_NAME,
                  },
                },
                {
                  urlPattern: TOOL_ROUTES_REGEX,
                  handler: 'NetworkFirst',
                  options: {
                    cacheName: TOOL_PAGES_CACHE_NAME,
                  },
                },
              ],
            },
          }),
        ]),
  ],
  build: {
    target: 'es2022',
    cssTarget: ['chrome120', 'firefox120', 'safari17'],
    modulePreload: { polyfill: false },
    minify: 'oxc',
    rolldownOptions: {
      output: {
        comments: { legal: false },
        codeSplitting: {
          groups: [
            {
              name: 'ui-workbench',
              test: isWorkbenchUiModule,
              includeDependenciesRecursively: false,
              priority: 20,
            },
            {
              name: 'app',
              tags: ['$initial'],
              priority: 30,
            },
          ],
        },
        chunkFileNames(chunkInfo) {
          const facade = chunkInfo.facadeModuleId ? normalizeId(chunkInfo.facadeModuleId) : '';
          const toolMatch = facade.match(/\/packages\/tools\/([^/]+)\//);
          if (toolMatch?.[1]) {
            return `assets/tool-${toolMatch[1]}-[hash].js`;
          }
          const engineMatch = facade.match(/\/packages\/engines\/(engine-[^/]+)\//);
          if (engineMatch?.[1]) {
            return `assets/${engineMatch[1]}-[hash].js`;
          }
          return 'assets/[name]-[hash].js';
        },
      },
    },
  },
  ssgOptions: {
    script: 'async',
    formatting: 'none',
    crittersOptions: false,
    includedRoutes() {
      return [...TOOLS_ROUTES, '/404'];
    },
    onPageRendered(route, renderedHTML) {
      const withoutInlineInitialState = renderedHTML.replace(
        /<script>window\.__INITIAL_STATE__=[\s\S]*?<\/script>/g,
        '',
      );
      return injectRouteHeadMeta(withoutInlineInitialState, route);
    },
    onFinished() {
      writeOfflineAssetsManifest();
      writeSitemapXml();
    },
  },
});
