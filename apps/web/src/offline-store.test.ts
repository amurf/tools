import { defineComponent, h } from 'vue';
import { cleanup, render, waitFor } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { HEAVY_ASSET_CACHE_NAME, notifyAssetCacheChanged } from '@suite/core';
import { useHeavyAssets } from '@suite/ui';
import {
  OFFLINE_MANIFEST_URL,
  createOfflineStore,
  fetchOfflineAssetsManifest,
  getCachedToolIds,
  parseOfflineAssetsManifest,
  serializeOfflineAssetsManifest,
  warmUpAllHeavyTools,
  warmUpStandardTools,
  warmUpTool,
  type OfflineAssetsManifest,
} from './offline-store.ts';
import {
  VALID_WASM_HEADER,
  createMemoryCacheStorage,
  requestKey,
} from './test-utils/memory-cache.ts';

afterEach(() => {
  cleanup();
});

const SAMPLE_MANIFEST: OfflineAssetsManifest = {
  version: 3,
  heavyThresholdBytes: 2 * 1024 * 1024,
  standard: {
    routes: ['/pdf', '/compress'],
    assets: [
      { url: '/assets/tool-pdf-1.js', bytes: 20_000 },
      { url: '/assets/mozjpeg-1.wasm', bytes: 250_000 },
    ],
    totalBytes: 270_000,
    tools: [
      {
        toolId: 'pdf',
        name: 'PDF Organizer & Redactor',
        route: '/pdf',
        assets: [{ url: '/assets/tool-pdf-1.js', bytes: 20_000 }],
        binaryBytes: 0,
        totalBytes: 20_000,
      },
      {
        toolId: 'compress',
        name: 'Image Compress & Convert',
        route: '/compress',
        assets: [{ url: '/assets/mozjpeg-1.wasm', bytes: 250_000 }],
        binaryBytes: 250_000,
        totalBytes: 250_000,
      },
    ],
  },
  heavy: [
    {
      toolId: 'bg',
      name: 'Background Remover',
      route: '/bg',
      assets: [
        { url: '/assets/tool-bg-1.js', bytes: 15_000 },
        { url: '/assets/ort-wasm-simd-1.wasm', bytes: 10_000_000 },
        { url: '/assets/u2netp-int8.onnx', bytes: 4_500_000 },
      ],
      binaryBytes: 14_500_000,
      totalBytes: 14_515_000,
    },
    {
      toolId: 'ocr',
      name: 'Text Extractor (OCR)',
      route: '/ocr',
      assets: [
        { url: '/assets/tool-ocr-1.js', bytes: 12_000 },
        { url: '/assets/tesseract-lstm-1.wasm', bytes: 2_500_000 },
        { url: '/assets/eng_fast.traineddata', bytes: 1_600_000 },
      ],
      binaryBytes: 4_100_000,
      totalBytes: 4_112_000,
    },
  ],
};

function makeFetchForManifest(
  manifest: OfflineAssetsManifest,
  fetchedUrls: string[] = [],
): typeof fetch {
  const wireV3 = serializeOfflineAssetsManifest(manifest);
  return vi.fn<typeof fetch>(async (input) => {
    const url = requestKey(input);
    fetchedUrls.push(url);
    if (url === OFFLINE_MANIFEST_URL) {
      return new Response(JSON.stringify(wireV3), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const body = url.endsWith('.wasm')
      ? new Uint8Array(VALID_WASM_HEADER)
      : new Uint8Array([1, 2, 3]);
    return new Response(body, { status: 200 });
  });
}

describe('unified offline-store & v3 manifest codec', () => {
  it('round-trips canonical v3 manifests and rejects legacy v2 manifests', () => {
    const wire = serializeOfflineAssetsManifest(SAMPLE_MANIFEST);
    expect(wire.version).toBe(3);
    expect(parseOfflineAssetsManifest(wire)).toEqual(SAMPLE_MANIFEST);

    expect(() =>
      parseOfflineAssetsManifest({
        version: 2,
        heavyThresholdBytes: 2 * 1024 * 1024,
        standard: { routes: ['/pdf'], assets: [], totalBytes: 0, tools: [] },
        heavy: [],
      }),
    ).toThrow(/version/i);
  });

  it('caches canonical v3 manifest in suite-tool-pages and reads it offline', async () => {
    const { cacheStorage, pages } = createMemoryCacheStorage();
    const fetchImpl = makeFetchForManifest(SAMPLE_MANIFEST);

    const online = await fetchOfflineAssetsManifest({
      cacheStorage,
      fetchImpl,
      isOffline: () => false,
    });
    expect(online).toEqual(SAMPLE_MANIFEST);
    const storedRaw: unknown = await pages.get(OFFLINE_MANIFEST_URL)?.clone().json();
    expect(storedRaw).toMatchObject({ version: 3 });

    const offline = await fetchOfflineAssetsManifest({
      cacheStorage,
      fetchImpl: vi.fn<typeof fetch>(() => Promise.reject(new Error('offline'))),
      isOffline: () => true,
    });
    expect(offline).toEqual(SAMPLE_MANIFEST);
  });

  it('rejects poisoned HTML fallbacks in suite-lazy-assets inside getCachedToolIds', async () => {
    const { cacheStorage } = createMemoryCacheStorage(
      {
        '/pdf': new Response('<html>pdf</html>', { status: 200 }),
        '/compress': new Response('<html>compress</html>', { status: 200 }),
      },
      {
        '/assets/tool-pdf-1.js': new Response('console.log(1)', {
          status: 200,
          headers: { 'Content-Type': 'application/javascript' },
        }),
        // Poisoned SPA fallback HTML for a WASM asset
        '/assets/mozjpeg-1.wasm': new Response('<!doctype html><html></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
      },
    );

    const cached = await getCachedToolIds(SAMPLE_MANIFEST.standard.tools, { cacheStorage });
    expect(cached.has('pdf')).toBe(true);
    expect(cached.has('compress')).toBe(false);
  });

  it('warms Standard tools without fetching Heavy Assets, then warms Heavy tools only on explicit opt-in', async () => {
    const { cacheStorage, pages, assets } = createMemoryCacheStorage();
    const fetchedUrls: string[] = [];
    const fetchImpl = makeFetchForManifest(SAMPLE_MANIFEST, fetchedUrls);

    const std = await warmUpStandardTools({ cacheStorage, fetchImpl });
    expect(std.standardToolCount).toBe(2);
    expect(pages.has('/pdf')).toBe(true);
    expect(assets.has('/assets/mozjpeg-1.wasm')).toBe(true);
    expect(fetchedUrls.some((u) => u.includes('u2netp') || u.includes('tesseract'))).toBe(false);

    const bgTool = SAMPLE_MANIFEST.heavy[0];
    if (!bgTool) throw new Error('Expected bg tool');
    await warmUpTool(bgTool, { cacheStorage, fetchImpl });
    expect(assets.has('/assets/u2netp-int8.onnx')).toBe(true);

    const heavyAll = await warmUpAllHeavyTools(SAMPLE_MANIFEST.heavy, { cacheStorage, fetchImpl });
    expect(heavyAll.cachedCount).toBeGreaterThanOrEqual(6);
    expect(assets.has('/assets/eng_fast.traineddata')).toBe(true);
  });

  it('drives OfflineStore directly via injected ports and syncs same-tab with useHeavyAssets', async () => {
    const { cacheStorage } = createMemoryCacheStorage();
    const fetchImpl = makeFetchForManifest(SAMPLE_MANIFEST);

    const { store, cleanup: cleanupStore } = createOfflineStore({
      cacheStorage,
      fetchImpl,
      isOffline: () => false,
    });

    const bgDescriptors = [
      { url: '/assets/ort-wasm-simd-1.wasm', label: 'ORT WASM', bytes: 10_000_000 },
      { url: '/assets/u2netp-int8.onnx', label: 'U2NetP', bytes: 4_500_000 },
    ] as const;

    const Host = defineComponent({
      setup() {
        const ctrl = useHeavyAssets(bgDescriptors, {
          cacheStorage,
          fetchImpl,
          isOffline: () => false,
        });
        return () => h('output', { 'data-testid': 'heavy-state' }, ctrl.state.value);
      },
    });

    const view = render(Host);
    await store.ensureLoaded();
    expect(store.getToolState('bg').state).toBe('idle');
    expect(view.getByTestId('heavy-state').textContent).toBe('idle');

    // Downloading /bg through OfflineStore immediately notifies useHeavyAssets in the same tab!
    await store.downloadTool('bg');
    expect(store.getToolState('bg').state).toBe('ready');

    await waitFor(() => {
      expect(view.getByTestId('heavy-state').textContent).toBe('ready');
    });

    // Same-tab cache eviction notifies both useHeavyAssets and OfflineStore back to idle.
    const lazyCache = await cacheStorage.open(HEAVY_ASSET_CACHE_NAME);
    await lazyCache.delete('/assets/u2netp-int8.onnx');
    notifyAssetCacheChanged('/assets/u2netp-int8.onnx');

    await waitFor(() => {
      expect(view.getByTestId('heavy-state').textContent).toBe('idle');
      expect(store.getToolState('bg').state).toBe('idle');
    });

    cleanupStore();
  });

  it('suppresses re-entrant inspectCachedTools scans during bulk downloadAllStandard', async () => {
    const { cacheStorage, assets } = createMemoryCacheStorage();
    const manifest = {
      version: 3,
      heavyThresholdBytes: 2 * 1024 * 1024,
      assets: [
        { url: '/assets/a.js', bytes: 10 },
        { url: '/assets/b.js', bytes: 10 },
        { url: '/assets/c.js', bytes: 10 },
        { url: '/assets/d.js', bytes: 10 },
      ],
      standard: {
        routes: ['/pdf', '/sign'],
        assetIndexes: [0, 1, 2, 3],
        totalBytes: 40,
        tools: [
          {
            toolId: 'pdf',
            name: 'PDF',
            route: '/pdf',
            assetIndexes: [0, 1],
            binaryBytes: 0,
            totalBytes: 20,
          },
          {
            toolId: 'sign',
            name: 'Sign',
            route: '/sign',
            assetIndexes: [2, 3],
            binaryBytes: 0,
            totalBytes: 20,
          },
        ],
      },
      heavy: [],
    };
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === '/offline-assets.json') {
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/assets/')) {
        return new Response('export const x = 1;', {
          status: 200,
          headers: { 'Content-Type': 'application/javascript' },
        });
      }
      return new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    });

    let openCalls = 0;
    const instrumentedCacheStorage: CacheStorage = {
      has: (name) => cacheStorage.has(name),
      delete: (name) => cacheStorage.delete(name),
      keys: () => cacheStorage.keys(),
      match: (req) => cacheStorage.match(req),
      open: async (name) => {
        openCalls += 1;
        return cacheStorage.open(name);
      },
    };

    const { store, cleanup: cleanupStore } = createOfflineStore({
      cacheStorage: instrumentedCacheStorage,
      fetchImpl,
      isOffline: () => false,
    });

    await store.ensureLoaded();
    openCalls = 0;
    await store.downloadAllStandard();
    expect(store.standardState.value).toBe('ready');
    // Only warmUpStandardTools + 1 initial inspectCachedTools should open caches (not once per asset write).
    expect(openCalls).toBeLessThanOrEqual(6);
    expect(assets.size).toBe(4);
    cleanupStore();
  });
});
