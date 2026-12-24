import { describe, expect, it, vi } from 'vite-plus/test';
import {
  HEAVY_ASSET_CACHE_NAME,
  HeavyAssetLoadError,
  ensureHeavyAssetsCached,
  getHeavyAssetsTotalBytes,
  isHeavyAssetSetCached,
  type HeavyAssetDescriptor,
  type HeavyAssetProgress,
} from './heavy-assets.ts';

function requestKey(req: RequestInfo | URL): string {
  if (typeof req === 'string') return req;
  return req instanceof URL ? req.href : req.url;
}

function createMemoryCacheStorage(): {
  readonly cacheStorage: CacheStorage;
  readonly store: Map<string, Response>;
} {
  const store = new Map<string, Response>();
  const cache: Cache = {
    match: async (request: RequestInfo | URL) => {
      const found = store.get(requestKey(request));
      return found ? found.clone() : undefined;
    },
    put: async (request: RequestInfo | URL, response: Response) => {
      store.set(requestKey(request), response.clone());
    },
    add: async () => {
      throw new Error('not implemented');
    },
    addAll: async () => {
      throw new Error('not implemented');
    },
    delete: async (request: RequestInfo | URL) => store.delete(requestKey(request)),
    keys: async () => [],
    matchAll: async () => [],
  };

  const cacheStorage: CacheStorage = {
    open: async (name: string) => {
      expect(name).toBe(HEAVY_ASSET_CACHE_NAME);
      return cache;
    },
    has: async () => true,
    delete: async () => true,
    keys: async () => [HEAVY_ASSET_CACHE_NAME],
    match: async () => undefined,
  };

  return { cacheStorage, store };
}

const BG_ASSETS: readonly HeavyAssetDescriptor[] = [
  { url: '/assets/ort-wasm-simd.wasm', bytes: 4000, label: 'ONNX Runtime WASM' },
  { url: '/assets/u2netp-int8.onnx', bytes: 6000, label: 'u2netp int8 model' },
];

describe('heavy-assets core helper', () => {
  it('computes total byte size and detects cached vs uncached sets in Cache Storage', async () => {
    expect(getHeavyAssetsTotalBytes(BG_ASSETS)).toBe(10_000);

    const { cacheStorage, store } = createMemoryCacheStorage();
    expect(await isHeavyAssetSetCached(BG_ASSETS, { cacheStorage })).toBe(false);

    store.set('/assets/ort-wasm-simd.wasm', new Response(new Uint8Array(4000)));
    expect(await isHeavyAssetSetCached(BG_ASSETS, { cacheStorage })).toBe(false);

    store.set('/assets/u2netp-int8.onnx', new Response(new Uint8Array(6000)));
    expect(await isHeavyAssetSetCached(BG_ASSETS, { cacheStorage })).toBe(true);
  });

  it('downloads uncached same-origin assets into Cache Storage with progress and skips on re-run', async () => {
    const { cacheStorage } = createMemoryCacheStorage();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      const size = url.includes('wasm') ? 4000 : 6000;
      return new Response(new Uint8Array(size), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    });

    const progressUpdates: HeavyAssetProgress[] = [];
    const first = await ensureHeavyAssetsCached(BG_ASSETS, {
      cacheStorage,
      fetchImpl,
      isOffline: () => false,
      onProgress: (p) => progressUpdates.push(p),
    });

    expect(first).toEqual({
      downloadedBytes: 10_000,
      fromCacheCount: 0,
      fetchedCount: 2,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(progressUpdates.at(-1)).toEqual({
      completedAssets: 2,
      totalAssets: 2,
      loadedBytes: 10_000,
      totalBytes: 10_000,
      ratio: 1,
    });
    expect(await isHeavyAssetSetCached(BG_ASSETS, { cacheStorage })).toBe(true);

    // Second run uses Cache Storage without calling fetch
    const second = await ensureHeavyAssetsCached(BG_ASSETS, {
      cacheStorage,
      fetchImpl,
      isOffline: () => true,
    });
    expect(second).toEqual({
      downloadedBytes: 0,
      fromCacheCount: 2,
      fetchedCount: 0,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('throws HeavyAssetLoadError(OFFLINE_UNCACHED) when offline and assets are not cached', async () => {
    const { cacheStorage } = createMemoryCacheStorage();
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });

    await expect(
      ensureHeavyAssetsCached(BG_ASSETS, {
        cacheStorage,
        fetchImpl,
        isOffline: () => true,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof HeavyAssetLoadError && err.code === 'OFFLINE_UNCACHED',
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects external non-/assets/ URLs to preserve connect-src self', async () => {
    const { cacheStorage } = createMemoryCacheStorage();
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(
      ensureHeavyAssetsCached([{ url: 'https://cdn.example.com/model.onnx', bytes: 1000 }], {
        cacheStorage,
        fetchImpl,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof HeavyAssetLoadError && err.code === 'INVALID_ASSET_URL',
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
