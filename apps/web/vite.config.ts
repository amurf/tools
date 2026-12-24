/// <reference types="vite-ssg" />
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { SUITE_NAME, SUITE_ROUTES, SUITE_TAGLINE, getRouteTitle } from '@suite/core';

const unheadNoopPath = path.resolve(import.meta.dirname, 'src/unhead-noop.ts');

function normalizeId(id: string): string {
  return id.replace(/\\/g, '/');
}

export default defineConfig({
  define: {
    __VUE_OPTIONS_API__: false,
    __VUE_PROD_DEVTOOLS__: false,
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
  },
  resolve: {
    alias: {
      '@unhead/vue/client': unheadNoopPath,
      '@unhead/vue/server': unheadNoopPath,
      'workbox-window': 'workbox-window/build/workbox-window.prod.mjs',
    },
  },
  plugins: [
    vue(),
    tailwindcss(),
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
          'assets/{app,IndexPage,AboutPage,geist,virtual_pwa,workbox}*.{js,css,woff2}',
        ],
        globIgnores: ['**/tool-*.js', '**/tool-*.css', '**/*.wasm'],
        navigateFallback: null,
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/assets/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'suite-lazy-assets',
            },
          },
        ],
      },
    }),
  ],
  build: {
    target: 'es2022',
    minify: 'oxc',
    rolldownOptions: {
      output: {
        comments: { legal: false },
        chunkFileNames(chunkInfo) {
          const facade = chunkInfo.facadeModuleId ? normalizeId(chunkInfo.facadeModuleId) : '';
          const toolMatch = facade.match(/\/packages\/tools\/(tool-[^/]+)\//);
          if (toolMatch?.[1]) {
            return `assets/${toolMatch[1]}-[hash].js`;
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
      return withoutInlineInitialState.replace(/<title>.*?<\/title>/, `<title>${title}</title>`);
    },
  },
});
