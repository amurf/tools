import { describe, expect, it, vi } from 'vite-plus/test';
import {
  fetchOfflineAssetsManifest,
  isToolCachedOffline,
  parseOfflineAssetsManifest,
  warmUpAllHeavyTools,
  warmUpHeavyTool,
  warmUpStandardTools,
  warmUpTool,
  type OfflineAssetsManifest,
} from './offline-warmup.ts';

function requestKey(req: RequestInfo | URL): string {
  if (typeof req === 'string') return req;
  return req instanceof URL ? req.href : req.url;
}

function makeCache(store: Map<string, Response>): Cache {
  return {
    match: async (req: RequestInfo | URL) => {
      const found = store.get(requestKey(req));
      return found ? found.clone() : undefined;
    },
    put: async (req: RequestInfo | URL, res: Response) => {
      store.set(requestKey(req), res.clone());
    },
    add: async () => {
      throw new Error('not implemented');
    },
    addAll: async () => {
      throw new Error('not implemented');
    },
    delete: async (req: RequestInfo | URL) => store.delete(requestKey(req)),
    keys: async () => [],
    matchAll: async () => [],
  };
}

function createMockCaches(): {
  readonly cacheStorage: CacheStorage;
  readonly pages: Map<string, Response>;
  readonly assets: Map<string, Response>;
} {
  const pages = new Map<string, Response>();
  const assets = new Map<string, Response>();

  const cacheStorage: CacheStorage = {
    open: async (name: string) => {
      if (name === 'suite-tool-pages') return makeCache(pages);
      if (name === 'suite-lazy-assets') return makeCache(assets);
      throw new Error(`Unexpected cache name: ${name}`);
    },
    has: async () => true,
    delete: async () => true,
    keys: async () => ['suite-tool-pages', 'suite-lazy-assets'],
    match: async () => undefined,
  };

  return { cacheStorage, pages, assets };
}

const VALID_WASM_BYTES = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

function makeAssetBytes(url: string): Uint8Array<ArrayBuffer> {
  return url.endsWith('.wasm') ? new Uint8Array(VALID_WASM_BYTES) : new Uint8Array([1, 2, 3]);
}

const SAMPLE_MANIFEST: OfflineAssetsManifest = {
  version: 2,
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

describe('two-tier offline-warmup', () => {
  it('parses v2 and deduplicated v3 manifests and rejects malformed structures', () => {
    expect(parseOfflineAssetsManifest(SAMPLE_MANIFEST)).toEqual(SAMPLE_MANIFEST);

    const v3Raw = {
      version: 3,
      heavyThresholdBytes: 2 * 1024 * 1024,
      assets: [
        { url: '/assets/tool-pdf-1.js', bytes: 20_000 },
        { url: '/assets/mozjpeg-1.wasm', bytes: 250_000 },
        { url: '/assets/tool-bg-1.js', bytes: 15_000 },
      ],
      standard: {
        routes: ['/pdf'],
        assetIndexes: [0, 1],
        totalBytes: 270_000,
        tools: [
          {
            toolId: 'pdf',
            name: 'PDF Organizer & Redactor',
            route: '/pdf',
            assetIndexes: [0],
            binaryBytes: 0,
            totalBytes: 20_000,
          },
        ],
      },
      heavy: [
        {
          toolId: 'bg',
          name: 'Background Remover',
          route: '/bg',
          assetIndexes: [2],
          binaryBytes: 0,
          totalBytes: 15_000,
        },
      ],
    };
    const parsedV3 = parseOfflineAssetsManifest(v3Raw);
    expect(parsedV3.version).toBe(2);
    expect(parsedV3.standard.assets).toEqual([
      { url: '/assets/tool-pdf-1.js', bytes: 20_000 },
      { url: '/assets/mozjpeg-1.wasm', bytes: 250_000 },
    ]);
    expect(parsedV3.standard.tools[0]?.assets).toEqual([
      { url: '/assets/tool-pdf-1.js', bytes: 20_000 },
    ]);
    expect(parsedV3.heavy[0]?.assets).toEqual([{ url: '/assets/tool-bg-1.js', bytes: 15_000 }]);
    // Expanded manifest round-trips cleanly through JSON serialization (used by Cache Storage)
    expect(parseOfflineAssetsManifest(JSON.parse(JSON.stringify(parsedV3)))).toEqual(parsedV3);

    expect(() => parseOfflineAssetsManifest({ routes: [], assets: [] })).toThrow(/manifest/i);
  });

  it('caches only Standard Tools during warmUpStandardTools and never fetches Heavy Assets', async () => {
    const { cacheStorage, pages, assets } = createMockCaches();
    const fetchedUrls: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      fetchedUrls.push(url);
      if (url === '/offline-assets.json') {
        return new Response(JSON.stringify(SAMPLE_MANIFEST), { status: 200 });
      }
      return new Response(makeAssetBytes(url), { status: 200 });
    });

    const result = await warmUpStandardTools({ cacheStorage, fetchImpl });

    expect(result.standardToolCount).toBe(2);
    expect(result.cachedCount).toBe(4);
    expect(result.totalBytes).toBe(270_000);
    expect([...pages.keys()]).toEqual(['/offline-assets.json', '/pdf', '/compress']);
    expect([...assets.keys()]).toEqual(['/assets/tool-pdf-1.js', '/assets/mozjpeg-1.wasm']);
    expect(fetchedUrls).not.toContain('/bg');
    expect(fetchedUrls).not.toContain('/assets/u2netp-int8.onnx');
    expect(fetchedUrls).not.toContain('/assets/eng_fast.traineddata');
  });

  it('warms a single opted-in Heavy Asset Tool and all Heavy Tools on explicit request', async () => {
    const { cacheStorage, pages, assets } = createMockCaches();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      return new Response(makeAssetBytes(url), { status: 200 });
    });

    const bgTool = SAMPLE_MANIFEST.heavy[0];
    expect(bgTool).toBeDefined();
    if (!bgTool) return;

    const single = await warmUpHeavyTool(bgTool, { cacheStorage, fetchImpl });
    expect(single.cachedCount).toBe(4);
    expect(single.totalBytes).toBe(14_515_000);
    expect(pages.has('/bg')).toBe(true);
    expect(assets.has('/assets/u2netp-int8.onnx')).toBe(true);
    expect(pages.has('/ocr')).toBe(false);

    // Warming all heavy tools refreshes HTML routes (with cache: 'no-cache') while skipping already-cached /bg assets
    const callsBeforeAll = fetchImpl.mock.calls.length;
    await warmUpAllHeavyTools(SAMPLE_MANIFEST.heavy, { cacheStorage, fetchImpl });
    expect(pages.has('/ocr')).toBe(true);
    expect(assets.has('/assets/eng_fast.traineddata')).toBe(true);
    const newCalls = fetchImpl.mock.calls.slice(callsBeforeAll);
    const newUrls = newCalls.map(([req]) => requestKey(req));
    expect(newUrls).toEqual([
      '/bg',
      '/ocr',
      '/assets/tool-ocr-1.js',
      '/assets/tesseract-lstm-1.wasm',
      '/assets/eng_fast.traineddata',
    ]);
    expect(newCalls[0]?.[1]?.cache).toBe('no-cache');
    expect(newCalls[1]?.[1]?.cache).toBe('no-cache');
  });

  it('always refreshes cached HTML routes with cache: no-cache to avoid stale chunk references', async () => {
    const { cacheStorage, pages, assets } = createMockCaches();
    pages.set('/pdf', new Response('<html>stale-v1</html>', { status: 200 }));
    assets.set(
      '/assets/tool-pdf-1.js',
      new Response('console.log("cached")', {
        status: 200,
        headers: { 'Content-Type': 'text/javascript' },
      }),
    );

    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      if (url === '/pdf' || url === '/compress') {
        return new Response(`<html>fresh-${url}</html>`, {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response(makeAssetBytes(url), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    });

    await warmUpStandardTools({ cacheStorage, fetchImpl, manifest: SAMPLE_MANIFEST });

    // /pdf HTML must have been overwritten with fresh response fetched with cache: 'no-cache'
    expect(await pages.get('/pdf')?.text()).toBe('<html>fresh-/pdf</html>');
    const pdfCall = fetchImpl.mock.calls.find(([req]) => requestKey(req) === '/pdf');
    expect(pdfCall?.[1]?.cache).toBe('no-cache');

    // Already-cached immutable JS asset was NOT re-fetched
    const jsCall = fetchImpl.mock.calls.find(
      ([req]) => requestKey(req) === '/assets/tool-pdf-1.js',
    );
    expect(jsCall).toBeUndefined();
  });

  it('rejects text/html SPA fallback responses when caching /assets/* entries', async () => {
    const { cacheStorage, assets } = createMockCaches();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      if (url.startsWith('/assets/')) {
        return new Response('<!doctype html><html>SPA fallback</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      return new Response('<html>ok</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    });

    await expect(
      warmUpStandardTools({ cacheStorage, fetchImpl, manifest: SAMPLE_MANIFEST }),
    ).rejects.toThrow(/html/i);
    expect(assets.size).toBe(0);
  });

  it('strips Content-Encoding headers and rejects corrupt .wasm magic during warm-up', async () => {
    const { cacheStorage, assets } = createMockCaches();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      if (url.startsWith('/assets/')) {
        return new Response(makeAssetBytes(url), {
          status: 200,
          headers: {
            'Content-Type': url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
            'Content-Encoding': 'br',
            'Content-Length': '4',
          },
        });
      }
      return new Response('<html>ok</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    });

    await warmUpStandardTools({ cacheStorage, fetchImpl, manifest: SAMPLE_MANIFEST });
    const cachedWasm = assets.get('/assets/mozjpeg-1.wasm');
    expect(cachedWasm).toBeDefined();
    expect(cachedWasm?.headers.has('content-encoding')).toBe(false);
    expect(cachedWasm?.headers.has('content-length')).toBe(false);

    const corruptCaches = createMockCaches();
    const corruptFetch = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      if (url.endsWith('.wasm')) {
        return new Response(new Uint8Array([0xff, 0xff, 0xff, 0xff]), {
          status: 200,
          headers: { 'Content-Type': 'application/wasm' },
        });
      }
      return new Response('ok', { status: 200 });
    });

    await expect(
      warmUpStandardTools({
        cacheStorage: corruptCaches.cacheStorage,
        fetchImpl: corruptFetch,
        manifest: SAMPLE_MANIFEST,
      }),
    ).rejects.toThrow(/corrupted|empty/i);
    expect(corruptCaches.assets.has('/assets/mozjpeg-1.wasm')).toBe(false);
  });

  it('warms a single Standard Tool and detects cached status accurately', async () => {
    const { cacheStorage, pages, assets } = createMockCaches();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      return new Response(makeAssetBytes(url), { status: 200 });
    });

    const pdfTool = SAMPLE_MANIFEST.standard.tools[0];
    const compressTool = SAMPLE_MANIFEST.standard.tools[1];
    expect(pdfTool).toBeDefined();
    expect(compressTool).toBeDefined();
    if (!pdfTool || !compressTool) return;

    expect(await isToolCachedOffline(pdfTool, { cacheStorage })).toBe(false);

    const result = await warmUpTool(pdfTool, { cacheStorage, fetchImpl });
    expect(result.cachedCount).toBe(2);
    expect(result.totalBytes).toBe(20_000);
    expect(pages.has('/pdf')).toBe(true);
    expect(assets.has('/assets/tool-pdf-1.js')).toBe(true);
    expect(pages.has('/compress')).toBe(false);
    expect(assets.has('/assets/mozjpeg-1.wasm')).toBe(false);

    expect(await isToolCachedOffline(pdfTool, { cacheStorage })).toBe(true);
    expect(await isToolCachedOffline(compressTool, { cacheStorage })).toBe(false);
  });

  it('caches /offline-assets.json (v2 and v3) on online fetch and reads it from Cache Storage when offline without calling fetch', async () => {
    const { cacheStorage } = createMockCaches();
    const v3Wire = {
      version: 3,
      heavyThresholdBytes: SAMPLE_MANIFEST.heavyThresholdBytes,
      assets: [
        { url: '/assets/tool-pdf-1.js', bytes: 20_000 },
        { url: '/assets/mozjpeg-1.wasm', bytes: 250_000 },
      ],
      standard: {
        routes: ['/pdf', '/compress'],
        assetIndexes: [0, 1],
        totalBytes: 270_000,
        tools: [
          {
            toolId: 'pdf',
            name: 'PDF Organizer & Redactor',
            route: '/pdf',
            assetIndexes: [0],
            binaryBytes: 0,
            totalBytes: 20_000,
          },
        ],
      },
      heavy: [],
    };
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      return new Response(JSON.stringify(v3Wire), { status: 200 });
    });

    const onlineLoaded = await fetchOfflineAssetsManifest({
      cacheStorage,
      fetchImpl,
      isOffline: () => false,
    });
    expect(onlineLoaded.standard.assets).toEqual([
      { url: '/assets/tool-pdf-1.js', bytes: 20_000 },
      { url: '/assets/mozjpeg-1.wasm', bytes: 250_000 },
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const offlineLoaded = await fetchOfflineAssetsManifest({
      cacheStorage,
      fetchImpl,
      isOffline: () => true,
    });
    expect(offlineLoaded).toEqual(onlineLoaded);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
