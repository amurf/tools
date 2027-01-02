// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vite-plus/test';
import {
  HEAVY_ASSET_CACHE_NAME,
  HeavyAssetLoadError,
  ensureHeavyAssetsCached,
  getHeavyAssetsTotalBytes,
  isHeavyAssetSetCached,
  loadCachedAssetBytes,
  notifyAssetCacheChanged,
  subscribeAssetCacheChanges,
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

const WASM_MAGIC = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

function makeValidPayload(url: string, size: number): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(Math.max(size, WASM_MAGIC.length));
  if (url.endsWith('.wasm')) {
    buf.set(WASM_MAGIC, 0);
  } else {
    buf.fill(0x42);
  }
  return buf;
}

const WASM_ASSET: HeavyAssetDescriptor = {
  url: '/assets/ort-wasm-simd.wasm',
  bytes: 4000,
  label: 'ONNX Runtime WASM',
};
const MODEL_ASSET: HeavyAssetDescriptor = {
  url: '/assets/u2netp-int8.onnx',
  bytes: 6000,
  label: 'u2netp int8 model',
};
const BG_ASSETS: readonly HeavyAssetDescriptor[] = [WASM_ASSET, MODEL_ASSET];

function createStorageWithErrors(errors: {
  putError?: unknown;
  deleteError?: unknown;
}): CacheStorage {
  const cache: Cache = {
    match: async () => undefined,
    put: async () => {
      if (errors.putError) throw errors.putError;
    },
    add: async () => {
      throw new Error('not implemented');
    },
    addAll: async () => {
      throw new Error('not implemented');
    },
    delete: async () => {
      if (errors.deleteError) throw errors.deleteError;
      return false;
    },
    keys: async () => [],
    matchAll: async () => [],
  };
  return {
    open: async () => cache,
    has: async () => true,
    delete: async () => true,
    keys: async () => [HEAVY_ASSET_CACHE_NAME],
    match: async () => undefined,
  };
}

function createValidWasmFetch() {
  return vi.fn<typeof fetch>(async (input) => {
    const url = requestKey(input);
    return new Response(makeValidPayload(url, 4000), {
      status: 200,
      headers: { 'Content-Type': 'application/wasm' },
    });
  });
}

describe('heavy-assets core helper', () => {
  it('computes total byte size and detects cached vs uncached sets in Cache Storage', async () => {
    expect(getHeavyAssetsTotalBytes(BG_ASSETS)).toBe(10_000);

    const { cacheStorage, store } = createMemoryCacheStorage();
    expect(await isHeavyAssetSetCached(BG_ASSETS, { cacheStorage })).toBe(false);

    store.set(
      '/assets/ort-wasm-simd.wasm',
      new Response(makeValidPayload('/assets/ort-wasm-simd.wasm', 4000)),
    );
    expect(await isHeavyAssetSetCached(BG_ASSETS, { cacheStorage })).toBe(false);

    store.set(
      '/assets/u2netp-int8.onnx',
      new Response(makeValidPayload('/assets/u2netp-int8.onnx', 6000)),
    );
    expect(await isHeavyAssetSetCached(BG_ASSETS, { cacheStorage })).toBe(true);
  });

  it('downloads uncached same-origin assets into Cache Storage with progress and skips on re-run', async () => {
    const { cacheStorage } = createMemoryCacheStorage();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      const size = url.includes('wasm') ? 4000 : 6000;
      return new Response(makeValidPayload(url, size), {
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

  it('strips Content-Encoding and Content-Length headers before writing to Cache Storage', async () => {
    const { cacheStorage, store } = createMemoryCacheStorage();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      const payload = makeValidPayload(url, 4000);
      return new Response(payload, {
        status: 200,
        headers: {
          'Content-Type': 'application/wasm',
          'Content-Encoding': 'br',
          'Content-Length': '1234',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    });

    await ensureHeavyAssetsCached([WASM_ASSET], {
      cacheStorage,
      fetchImpl,
      isOffline: () => false,
    });

    const cached = store.get('/assets/ort-wasm-simd.wasm');
    expect(cached).toBeDefined();
    expect(cached?.headers.has('content-encoding')).toBe(false);
    expect(cached?.headers.has('content-length')).toBe(false);
    expect(cached?.headers.get('content-type')).toBe('application/wasm');
    expect(cached?.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('rejects text/html SPA fallback responses and never poisons Cache Storage', async () => {
    const { cacheStorage, store } = createMemoryCacheStorage();
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    );

    await expect(
      ensureHeavyAssetsCached([MODEL_ASSET], {
        cacheStorage,
        fetchImpl,
        isOffline: () => false,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof HeavyAssetLoadError && err.code === 'NETWORK_ERROR',
    );
    expect(store.has('/assets/u2netp-int8.onnx')).toBe(false);
  });

  it('rejects .wasm payloads without \\0asm magic bytes and empty payloads before caching', async () => {
    const { cacheStorage, store } = createMemoryCacheStorage();
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(new Uint8Array([0x3c, 0x21, 0x44, 0x4f]), {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        }),
    );

    await expect(
      ensureHeavyAssetsCached([WASM_ASSET], {
        cacheStorage,
        fetchImpl,
        isOffline: () => false,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof HeavyAssetLoadError && err.code === 'NETWORK_ERROR',
    );
    expect(store.has('/assets/ort-wasm-simd.wasm')).toBe(false);

    const emptyFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(new Uint8Array(0), {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        }),
    );
    await expect(
      ensureHeavyAssetsCached([MODEL_ASSET], {
        cacheStorage,
        fetchImpl: emptyFetch,
        isOffline: () => false,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof HeavyAssetLoadError && err.code === 'NETWORK_ERROR',
    );
    expect(store.has('/assets/u2netp-int8.onnx')).toBe(false);
  });

  it('evicts existing corrupt cache entries and re-fetches when forceRefresh is true', async () => {
    const { cacheStorage, store } = createMemoryCacheStorage();
    store.set(
      '/assets/ort-wasm-simd.wasm',
      new Response(new Uint8Array([0xff, 0xff, 0xff, 0xff]), {
        status: 200,
        headers: { 'Content-Type': 'application/wasm' },
      }),
    );

    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      return new Response(makeValidPayload(url, 4000), {
        status: 200,
        headers: { 'Content-Type': 'application/wasm' },
      });
    });

    const result = await ensureHeavyAssetsCached([WASM_ASSET], {
      cacheStorage,
      fetchImpl,
      isOffline: () => false,
      forceRefresh: true,
    });

    expect(result.fetchedCount).toBe(1);
    expect(result.fromCacheCount).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const updated = store.get('/assets/ort-wasm-simd.wasm');
    expect(updated).toBeDefined();
    if (!updated) return;
    const updatedBytes = new Uint8Array(await updated.arrayBuffer());
    expect(Array.from(updatedBytes.slice(0, 4))).toEqual([0x00, 0x61, 0x73, 0x6d]);
  });

  it('falls back gracefully when Cache Storage throws SecurityError (Firefox Private Browsing)', async () => {
    const securityErrorStorage: CacheStorage = {
      open: async () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
      has: async () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
      delete: async () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
      keys: async () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
      match: async () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    };

    expect(await isHeavyAssetSetCached(BG_ASSETS, { cacheStorage: securityErrorStorage })).toBe(
      false,
    );

    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      return new Response(makeValidPayload(url, url.includes('wasm') ? 4000 : 6000), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    });

    const result = await ensureHeavyAssetsCached(BG_ASSETS, {
      cacheStorage: securityErrorStorage,
      fetchImpl,
      isOffline: () => false,
    });

    expect(result).toEqual({
      downloadedBytes: 10_000,
      fromCacheCount: 0,
      fetchedCount: 2,
    });
  });

  it('streams response body chunks to emit intermediate byte-level progress', async () => {
    const { cacheStorage } = createMemoryCacheStorage();
    const chunk1 = new Uint8Array(2000);
    chunk1.set(WASM_MAGIC, 0);
    const chunk2 = new Uint8Array(2000).fill(1);

    const fetchImpl = vi.fn<typeof fetch>(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(chunk1);
          controller.enqueue(chunk2);
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'application/wasm' },
      });
    });

    const progressUpdates: HeavyAssetProgress[] = [];
    await ensureHeavyAssetsCached([WASM_ASSET], {
      cacheStorage,
      fetchImpl,
      isOffline: () => false,
      onProgress: (p) => progressUpdates.push(p),
    });

    expect(progressUpdates.some((p) => p.loadedBytes === 2000 && p.ratio === 0.5)).toBe(true);
    expect(progressUpdates.at(-1)?.ratio).toBe(1);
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

  it('loadCachedAssetBytes reads valid cache hits, evicts poisoned entries, backfills stripped responses, and rejects traversal URLs', async () => {
    const { cacheStorage, store } = createMemoryCacheStorage();

    const unusedFetch = vi.fn<typeof fetch>();
    await expect(
      loadCachedAssetBytes('/assets/../secret.wasm', { cacheStorage, fetchImpl: unusedFetch }),
    ).rejects.toMatchObject({ code: 'INVALID_ASSET_URL' });
    await expect(
      loadCachedAssetBytes('https://evil.example/model.onnx', {
        cacheStorage,
        fetchImpl: unusedFetch,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ASSET_URL' });
    expect(unusedFetch).not.toHaveBeenCalled();

    store.set(
      '/assets/ort-wasm-simd.wasm',
      new Response(new Uint8Array([0x3c, 0x21, 0x44, 0x4f]), {
        status: 200,
        headers: { 'Content-Type': 'application/wasm' },
      }),
    );

    const validWasm = makeValidPayload('/assets/ort-wasm-simd.wasm', 16);
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      return new Response(validWasm, {
        status: 200,
        headers: {
          'Content-Type': 'application/wasm',
          'Content-Encoding': 'br',
          'Content-Length': '9',
        },
      });
    });

    const loaded = await loadCachedAssetBytes('/assets/ort-wasm-simd.wasm', {
      label: 'ONNX Runtime WASM',
      cacheStorage,
      fetchImpl,
    });

    expect(loaded).toEqual(validWasm);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const backfilled = store.get('/assets/ort-wasm-simd.wasm');
    expect(backfilled?.headers.has('content-encoding')).toBe(false);
    expect(backfilled?.headers.has('content-length')).toBe(false);
    expect(backfilled?.headers.get('x-tools-byte-length')).toBe(String(validWasm.byteLength));

    const cachedAgain = await loadCachedAssetBytes('/assets/ort-wasm-simd.wasm', {
      cacheStorage,
      fetchImpl,
    });
    expect(cachedAgain).toEqual(validWasm);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const failingFetch = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      loadCachedAssetBytes('/assets/u2netp-int8.onnx', {
        label: 'segmentation model',
        cacheStorage,
        fetchImpl: failingFetch,
        isOffline: () => false,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof HeavyAssetLoadError && err.code === 'NETWORK_ERROR',
    );
    await expect(
      loadCachedAssetBytes('/assets/u2netp-int8.onnx', {
        label: 'segmentation model',
        cacheStorage,
        fetchImpl: failingFetch,
        isOffline: () => true,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HeavyAssetLoadError &&
        err.code === 'OFFLINE_UNCACHED' &&
        err.message.includes('while offline'),
    );
  });

  it('isolates subscriber errors when notifying asset cache changes', () => {
    const received: Array<string | undefined> = [];
    const unsubThrowing = subscribeAssetCacheChanges(() => {
      throw new Error('subscriber boom');
    });
    const unsubHealthy = subscribeAssetCacheChanges((url) => {
      received.push(url);
    });
    try {
      expect(() => notifyAssetCacheChanged('/assets/u2netp-int8.onnx')).not.toThrow();
      expect(received).toEqual(['/assets/u2netp-int8.onnx']);
    } finally {
      unsubThrowing();
      unsubHealthy();
    }
  });

  it('degrades cleanly on Cache Storage put/delete errors without falsely notifying subscribers', async () => {
    const notified: Array<string | undefined> = [];
    const unsub = subscribeAssetCacheChanges((url) => {
      notified.push(url);
    });

    try {
      for (const putError of [
        new DOMException('Quota exceeded', 'QuotaExceededError'),
        new DOMException('Corrupt backing store', 'UnknownError'),
        new TypeError('Uncacheable response'),
      ]) {
        const result = await ensureHeavyAssetsCached([WASM_ASSET], {
          cacheStorage: createStorageWithErrors({
            putError,
            deleteError: new DOMException('Restricted storage', 'SecurityError'),
          }),
          fetchImpl: createValidWasmFetch(),
          isOffline: () => false,
          forceRefresh: true,
        });
        expect(result).toEqual({
          downloadedBytes: 4000,
          fromCacheCount: 0,
          fetchedCount: 1,
        });
      }
      expect(notified).toEqual([]);

      const loaded = await loadCachedAssetBytes(WASM_ASSET.url, {
        cacheStorage: createStorageWithErrors({
          putError: new DOMException('Aborted transaction', 'AbortError'),
          deleteError: new DOMException('SQLite I/O error', 'UnknownError'),
        }),
        fetchImpl: createValidWasmFetch(),
        isOffline: () => false,
      });
      expect(loaded.byteLength).toBe(4000);
      expect(notified).toEqual([]);
    } finally {
      unsub();
    }
  });
});
