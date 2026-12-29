/// <reference types="vite-ssg" />
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { SUITE_NAME, SUITE_ROUTES, SUITE_TAGLINE, SUITE_TOOLS, getRouteTitle } from '@suite/core';
import { readHeavyAssetsManifest } from '../../scripts/fetch-heavy-assets.mjs';
import { buildTwoTierOfflineManifest } from '../../scripts/offline-manifest.mjs';

const unheadNoopPath = path.resolve(import.meta.dirname, 'src/unhead-noop.ts');
const toolLoaderFilePath = path.resolve(import.meta.dirname, 'src/toolLoaders.ts');
const distDir = path.resolve(import.meta.dirname, 'dist');
const TOOL_ROUTES = SUITE_TOOLS.map((tool) => tool.route);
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
  const routesSource = existsSync(toolLoaderFilePath)
    ? readFileSync(toolLoaderFilePath, 'utf8')
    : '';
  const manifest = buildTwoTierOfflineManifest({
    distDir,
    tools: SUITE_TOOLS,
    heavyAssetsManifest,
    routesSource,
  });
  writeFileSync(path.join(distDir, 'offline-assets.json'), JSON.stringify(manifest));
}

const HTML_TITLE_RE = /<title>[\s\S]*?<\/title>/;

function replaceHtmlTitle(html: string, title: string): string {
  if (!HTML_TITLE_RE.test(html)) {
    throw new Error(`Expected <title> element when setting route title "${title}"`);
  }
  const safeTitle = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return html.replace(HTML_TITLE_RE, () => `<title>${safeTitle}</title>`);
}

function suiteHtmlMetadataPlugin(): Plugin {
  return {
    name: 'suite-html-metadata',
    transformIndexHtml(html) {
      return {
        html: replaceHtmlTitle(html, SUITE_NAME),
        tags: [
          {
            tag: 'meta',
            attrs: { name: 'description', content: SUITE_TAGLINE },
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
function suiteOfflineManifestPlugin(): Plugin {
  return {
    name: 'suite-offline-manifest',
    apply: 'build',
    closeBundle() {
      writeOfflineAssetsManifest();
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
    suiteHtmlMetadataPlugin(),
    ...(process.env.SUITE_SKIP_PWA === '1'
      ? []
      : [
          suiteOfflineManifestPlugin(),
          VitePWA({
            registerType: 'prompt',
            injectRegister: false,
            manifest: {
              name: SUITE_NAME,
              short_name: SUITE_NAME,
              description: SUITE_TAGLINE,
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
                    cacheName: 'suite-lazy-assets',
                  },
                },
                {
                  urlPattern: TOOL_ROUTES_REGEX,
                  handler: 'NetworkFirst',
                  options: {
                    cacheName: 'suite-tool-pages',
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
          const toolMatch = facade.match(/\/packages\/tools\/(tool-[^/]+)\//);
          if (toolMatch?.[1]) {
            return `assets/${toolMatch[1]}-[hash].js`;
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
      return [...SUITE_ROUTES];
    },
    onPageRendered(route, renderedHTML) {
      const title = getRouteTitle(route);
      const withoutInlineInitialState = renderedHTML.replace(
        /<script>window\.__INITIAL_STATE__=[\s\S]*?<\/script>/g,
        '',
      );
      return replaceHtmlTitle(withoutInlineInitialState, title);
    },
    onFinished() {
      writeOfflineAssetsManifest();
    },
  },
});
