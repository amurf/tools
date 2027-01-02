/// <reference types="vite-ssg" />
import { execFileSync } from 'node:child_process';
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
import {
  HOME_DESC,
  buildSitemapXml,
  getRouteSourcePaths,
  injectRouteHeadMeta,
  replaceHtmlTitle,
} from '../../scripts/seo-meta.mjs';
import { TOOL_COPY } from './src/index-copy.ts';
import { TOOL_PACKAGE_BY_ID } from './src/tool-packages.ts';

const fromHere = (p: string) => path.resolve(import.meta.dirname, p);
const unheadNoopPath = fromHere('src/unhead-noop.ts');
const distDir = fromHere('dist');
const distGraphPath = fromHere('.cache/dist-graph.json');
let capturedDistGraph: DistGraph | null = null;
let cachedShellFontHref: string | null = null;

const TOOL_PACKAGES_BY_ROUTE: Readonly<Record<string, string>> = Object.fromEntries(
  TOOLS.map((t) => [t.route, TOOL_PACKAGE_BY_ID[t.id]]),
);
const SAME_ORIGIN_TOOL_ROUTES_REGEX = new RegExp(
  `://[^/]+(?:${TOOLS.map((t) => t.route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})/?(?:[?#]|$)`,
);
const sampleToolRouteMatch = SAME_ORIGIN_TOOL_ROUTES_REGEX.exec(
  `${TOOLS_ORIGIN}${TOOLS[0]?.route ?? '/pdf'}`,
);
if (!sampleToolRouteMatch || sampleToolRouteMatch.index === 0) {
  throw new Error(
    'SAME_ORIGIN_TOOL_ROUTES_REGEX must match at a non-zero index so Workbox RegExpRoute restricts matching to sameOrigin.',
  );
}

const EXCLUDED_UI_MODULES_RE =
  /\/packages\/ui\/src\/(?:components\/(?:ShellLayout|QuietFooter|StatusPill|ToolLazyLoader|DiagnosticsBanner|HeavyAssetCue)\.vue|composables\/useHeavyAssets\.ts|styles\/|index\.ts)/;
const EXCLUDED_CORE_MODULES_RE =
  /\/packages\/core\/src\/(?:tools|tool-categories|diagnostics|heavy-assets|bytes|keyboard|index)\.ts/;

const normalizeId = (id: string): string => id.replace(/\\/g, '/');

function resolveShellFontHref(): string | null {
  if (cachedShellFontHref !== null) return cachedShellFontHref;
  const assetsDir = path.join(distDir, 'assets');
  const font = existsSync(assetsDir)
    ? readdirSync(assetsDir).find((f) => /^geist-.*\.woff2$/i.test(f))
    : undefined;
  return font ? (cachedShellFontHref = `/assets/${font}`) : null;
}

function writeOfflineAssetsManifest(): void {
  if (!existsSync(path.join(distDir, 'assets'))) return;
  const distGraph = capturedDistGraph ?? readDistGraph(distGraphPath);
  if (!distGraph) {
    throw new Error(`Missing Rolldown build graph at ${distGraphPath}.`);
  }
  const manifest = buildTwoTierOfflineManifest({
    distDir,
    tools: TOOLS,
    heavyAssetsManifest: readHeavyAssetsManifest(),
    distGraph,
  });
  writeFileSync(path.join(distDir, 'offline-assets.json'), JSON.stringify(manifest));
}

function gitLastModDate(paths: readonly string[]): string | null {
  try {
    const out = execFileSync(
      'git',
      ['log', '-1', '--format=%cs', ...(paths.length > 0 ? ['--', ...paths] : [])],
      { cwd: fromHere('../..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

function getRouteLastMod(route: string, fallback: string | null): string | null {
  const paths = getRouteSourcePaths(route, TOOL_PACKAGES_BY_ROUTE);
  return (paths.length > 0 ? gitLastModDate(paths) : null) ?? fallback;
}

function writeSitemapXml(): void {
  if (!existsSync(distDir)) return;
  const fallbackLastMod = gitLastModDate([]);
  writeFileSync(
    path.join(distDir, 'sitemap.xml'),
    buildSitemapXml({
      routes: TOOLS_ROUTES,
      origin: TOOLS_ORIGIN,
      getLastMod: (route) => getRouteLastMod(route, fallbackLastMod),
    }),
  );
}

function isWorkbenchUiModule(rawId: string): boolean {
  const id = normalizeId(rawId).split('?', 1)[0] ?? '';
  return (
    (id.includes('/packages/ui/src/') && !EXCLUDED_UI_MODULES_RE.test(id)) ||
    (id.includes('/packages/core/src/') && !EXCLUDED_CORE_MODULES_RE.test(id))
  );
}

let isSsrBuild = false;
const toolsPlugins: Plugin[] = [
  {
    name: 'tools-split-css-layers',
    transform(code, id) {
      if (/[?&](?:raw|url)\b/.test(id)) return null;
      const cleanId = normalizeId(id).split('?', 1)[0] ?? '';
      if (!cleanId.endsWith('/app.css') && !cleanId.endsWith('/workbench.css')) return null;
      const next = liftResponsiveUtilityLayers(code);
      return next === code ? null : { code: next, map: null };
    },
    generateBundle(_options, bundle) {
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type !== 'asset' || !fileName.endsWith('.css') || typeof item.source !== 'string')
          continue;
        item.source = liftResponsiveUtilityLayers(item.source);
      }
    },
  },
  {
    name: 'tools-html-metadata',
    transformIndexHtml: (html) => ({
      html: replaceHtmlTitle(html, getRouteTitle('/')),
      tags: [{ tag: 'meta', attrs: { name: 'description', content: HOME_DESC }, injectTo: 'head' }],
    }),
  },
  {
    name: 'tools-offline-manifest',
    apply: 'build',
    configResolved(cfg) {
      isSsrBuild = Boolean(cfg.build.ssr);
    },
    generateBundle(_options, bundle) {
      if (isSsrBuild || !Object.keys(bundle).some((k) => k.startsWith('assets/'))) return;
      capturedDistGraph = extractDistGraphFromBundle(bundle, {
        toolPackagesByRoute: TOOL_PACKAGES_BY_ROUTE,
      });
      writeDistGraph(distGraphPath, capturedDistGraph);
    },
    closeBundle() {
      if (
        !isSsrBuild &&
        process.env.TOOLS_SKIP_PWA !== '1' &&
        existsSync(path.join(distDir, 'index.html'))
      ) {
        writeOfflineAssetsManifest();
      }
    },
  },
];

const pwaPlugins =
  process.env.TOOLS_SKIP_PWA === '1'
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
              { src: '/pwa-192.png', sizes: '192x192', type: 'image/png' },
              { src: '/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
            ],
          },
          workbox: {
            globPatterns: [
              '{index,about}.html',
              'favicon.svg',
              'assets/{app,IndexPage,AboutPage,DiagnosticsBanner,toolRoute,keyboard,geist}*.{js,css,woff2}',
            ],
            globIgnores: [
              '**/tool-*.{js,css}',
              '**/{engine,ui-workbench}-*.js',
              '**/*.{wasm,onnx,traineddata,ort,bin,gz}',
              'offline-assets.json',
            ],
            navigateFallback: null,
            cleanupOutdatedCaches: true,
            runtimeCaching: [
              {
                urlPattern: ({ url, sameOrigin }) =>
                  sameOrigin && url.pathname.startsWith('/assets/'),
                handler: 'CacheFirst',
                options: { cacheName: HEAVY_ASSET_CACHE_NAME },
              },
              {
                urlPattern: SAME_ORIGIN_TOOL_ROUTES_REGEX,
                handler: 'NetworkFirst',
                options: { cacheName: TOOL_PAGES_CACHE_NAME },
              },
            ],
          },
        }),
      ];

export default defineConfig({
  define: {
    __VUE_OPTIONS_API__: false,
    __VUE_PROD_DEVTOOLS__: false,
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
  },
  optimizeDeps: {
    include: [
      '@tools/ocr > tesseract.js-core/tesseract-core-lstm.js',
      '@tools/pdf > @tools/engine-pdf > @cantoo/pdf-lib',
      '@tools/pdf > @tools/engine-pdf > pdfjs-dist/legacy/build/pdf.mjs',
      '@tools/image-edit > exifr',
    ],
  },
  resolve: {
    alias: { '@unhead/vue/client': unheadNoopPath, '@unhead/vue/server': unheadNoopPath },
  },
  plugins: [vue(), tailwindcss(), ...toolsPlugins, ...pwaPlugins],
  build: {
    target: 'es2022',
    cssTarget: ['chrome120', 'firefox120', 'safari17'],
    modulePreload: { polyfill: false },
    reportCompressedSize: false,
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
            { name: 'app', tags: ['$initial'], priority: 30 },
          ],
        },
        chunkFileNames(chunkInfo) {
          const facade = chunkInfo.facadeModuleId ? normalizeId(chunkInfo.facadeModuleId) : '';
          const m = facade.match(/\/packages\/(?:tools\/([^/]+)|engines\/(engine-[^/]+))\//);
          return m?.[1]
            ? `assets/tool-${m[1]}-[hash].js`
            : m?.[2]
              ? `assets/${m[2]}-[hash].js`
              : 'assets/[name]-[hash].js';
        },
      },
    },
  },
  ssgOptions: {
    script: 'async',
    formatting: 'none',
    crittersOptions: false,
    includedRoutes: () => [...TOOLS_ROUTES, '/404'],
    onPageRendered: (route, html) =>
      injectRouteHeadMeta(
        html.replace(/<script>window\.__INITIAL_STATE__=[\s\S]*?<\/script>/g, ''),
        {
          route,
          title: getRouteTitle(route),
          origin: TOOLS_ORIGIN,
          siteName: TOOLS_NAME,
          tools: TOOLS,
          toolCopy: TOOL_COPY,
          fontHref: resolveShellFontHref(),
        },
      ),
    onFinished() {
      writeOfflineAssetsManifest();
      writeSitemapXml();
    },
  },
});
