import { vi } from 'vite-plus/test';
import {
  HEAVY_ASSET_CACHE_NAME,
  serializeOfflineAssetsManifest,
  type OfflineAssetsManifest,
} from '@tools/core';
import { OFFLINE_MANIFEST_URL, TOOL_PAGES_CACHE_NAME } from '../offline-store.ts';

export const VALID_WASM_HEADER = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

export function requestKey(req: RequestInfo | URL): string {
  if (typeof req === 'string') return req;
  return req instanceof URL ? req.href : req.url;
}

export interface MemoryCacheHarness {
  readonly cacheStorage: CacheStorage;
  readonly stores: Map<string, Map<string, Response>>;
  readonly pages: Map<string, Response>;
  readonly assets: Map<string, Response>;
}

/**
 * Shared local-substitutable in-memory `CacheStorage` adapter for offline store and UI tests.
 */
export function createMemoryCacheStorage(
  initialPages: Readonly<Record<string, Response>> = {},
  initialAssets: Readonly<Record<string, Response>> = {},
): MemoryCacheHarness {
  const pages = new Map<string, Response>(Object.entries(initialPages));
  const assets = new Map<string, Response>(Object.entries(initialAssets));
  const stores = new Map<string, Map<string, Response>>([
    [TOOL_PAGES_CACHE_NAME, pages],
    [HEAVY_ASSET_CACHE_NAME, assets],
  ]);

  const cacheStorage: CacheStorage = {
    open: async (name: string) => {
      let store = stores.get(name);
      if (!store) {
        store = new Map();
        stores.set(name, store);
      }
      return {
        match: async (req: RequestInfo | URL) => store.get(requestKey(req))?.clone(),
        put: async (req: RequestInfo | URL, res: Response) => {
          store.set(requestKey(req), res.clone());
        },
        add: async () => {},
        addAll: async () => {},
        delete: async (req: RequestInfo | URL) => store.delete(requestKey(req)),
        keys: async () => [...store.keys()].map((url) => new Request(`http://localhost${url}`)),
        matchAll: async () => [],
      };
    },
    has: async (name: string) => stores.has(name),
    delete: async (name: string) => stores.delete(name),
    keys: async () => [...stores.keys()],
    match: async () => undefined,
  };

  return { cacheStorage, stores, pages, assets };
}

/**
 * Stubs global `caches` and `fetch` serving a canonical v3 `offline-assets.json` payload.
 */
export function stubOfflineBrowserEnv(
  manifest: OfflineAssetsManifest,
  initialAssets: Readonly<Record<string, Response>> = {},
  initialPages: Readonly<Record<string, Response>> = {},
): {
  readonly fetchedUrls: string[];
  readonly cache: MemoryCacheHarness;
} {
  const cache = createMemoryCacheStorage(initialPages, initialAssets);
  const fetchedUrls: string[] = [];
  const wireV3 = serializeOfflineAssetsManifest(manifest);

  vi.stubGlobal('caches', cache.cacheStorage);
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      fetchedUrls.push(url);
      if (url === OFFLINE_MANIFEST_URL) {
        return new Response(JSON.stringify(wireV3), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (!url.startsWith('/assets/')) {
        return new Response('<!doctype html><html></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      const body = url.endsWith('.wasm')
        ? new Uint8Array(VALID_WASM_HEADER)
        : new Uint8Array([1, 2, 3]);
      return new Response(body, { status: 200 });
    }),
  );

  return { fetchedUrls, cache };
}
