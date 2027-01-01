import { defineComponent, h } from 'vue';
import { cleanup, render, waitFor } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { HEAVY_ASSET_CACHE_NAME, type HeavyAssetDescriptor } from '@tools/core';
import { useHeavyAssets, type UseHeavyAssetsController } from './useHeavyAssets.ts';

const DESCRIPTORS: readonly HeavyAssetDescriptor[] = [
  { url: '/assets/model.onnx', bytes: 4096, label: 'Test model' },
];

function createMemoryCacheStorage(): {
  readonly cacheStorage: CacheStorage;
  readonly store: Map<string, Response>;
} {
  const store = new Map<string, Response>();
  const cache: Cache = {
    match: async (req) => {
      const key = typeof req === 'string' ? req : req instanceof URL ? req.href : req.url;
      return store.get(key)?.clone();
    },
    put: async (req, res) => {
      const key = typeof req === 'string' ? req : req instanceof URL ? req.href : req.url;
      store.set(key, res.clone());
    },
    add: async () => {
      throw new Error('unused');
    },
    addAll: async () => {
      throw new Error('unused');
    },
    delete: async (req) => {
      const key = typeof req === 'string' ? req : req instanceof URL ? req.href : req.url;
      return store.delete(key);
    },
    keys: async () => [],
    matchAll: async () => [],
  };

  const cacheStorage: CacheStorage = {
    open: async () => cache,
    has: async () => true,
    delete: async () => true,
    keys: async () => [HEAVY_ASSET_CACHE_NAME],
    match: async () => undefined,
  };

  return { cacheStorage, store };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useHeavyAssets', () => {
  it('checks cache on mount, downloads assets with progress, and preserves offline-uncached on cancel while offline', async () => {
    let offline = false;
    const { cacheStorage } = createMemoryCacheStorage();
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      return new Response(new Uint8Array(4096).fill(1), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    });

    let controller!: UseHeavyAssetsController;
    const Host = defineComponent({
      setup() {
        controller = useHeavyAssets(DESCRIPTORS, {
          cacheStorage,
          fetchImpl,
          isOffline: () => offline,
        });
        return () => h('div', controller.state.value);
      },
    });

    render(Host);
    await waitFor(() => {
      expect(controller.state.value).toBe('idle');
    });
    expect(controller.totalBytes.value).toBe(4096);

    const ok = await controller.download();
    expect(ok).toBe(true);
    expect(controller.state.value).toBe('ready');
    expect(controller.progress.value).toBe(100);

    // Offline cancel preserves offline-uncached instead of resetting to idle
    offline = true;
    const slowFetch = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );

    let offlineController!: UseHeavyAssetsController;
    const OfflineHost = defineComponent({
      setup() {
        offlineController = useHeavyAssets(DESCRIPTORS, {
          cacheStorage: createMemoryCacheStorage().cacheStorage,
          fetchImpl: slowFetch,
          isOffline: () => offline,
          checkOnMount: false,
        });
        return () => h('div', offlineController.state.value);
      },
    });
    render(OfflineHost);

    // Trigger download while temporarily online, then switch offline and cancel
    offline = false;
    const pending = offlineController.download();
    expect(offlineController.state.value).toBe('downloading');
    offline = true;
    offlineController.cancel();
    expect(offlineController.state.value).toBe('offline-uncached');
    expect(await pending).toBe(false);
    expect(offlineController.state.value).toBe('offline-uncached');
  });

  it('guards against stale forceRefresh aborts and late mount checkCache overwriting active downloads', async () => {
    const { cacheStorage } = createMemoryCacheStorage();
    const deferredCheck: { resolve?: () => void } = {};
    const delayedCacheStorage: CacheStorage = {
      has: (name) => cacheStorage.has(name),
      delete: (name) => cacheStorage.delete(name),
      keys: () => cacheStorage.keys(),
      match: (req) => cacheStorage.match(req),
      open: async (name) => {
        if (!deferredCheck.resolve) {
          await new Promise<void>((resolve) => {
            deferredCheck.resolve = resolve;
          });
        }
        return cacheStorage.open(name);
      },
    };

    let fetchCount = 0;
    const fetchImpl = vi.fn<typeof fetch>((_input, init) => {
      fetchCount += 1;
      const callIndex = fetchCount;
      if (callIndex === 1) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return Promise.resolve(
        new Response(new Uint8Array(4096).fill(2), {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        }),
      );
    });

    let controller!: UseHeavyAssetsController;
    const Host = defineComponent({
      setup() {
        controller = useHeavyAssets(DESCRIPTORS, {
          cacheStorage: delayedCacheStorage,
          fetchImpl,
          isOffline: () => false,
        });
        return () => h('div', controller.state.value);
      },
    });
    render(Host);

    // Start first download while mount-time checkCache is still pending
    const firstDownload = controller.download();
    expect(controller.state.value).toBe('downloading');

    // Late checkCache resolves and must not clobber 'downloading'
    deferredCheck.resolve?.();
    await waitFor(() => {
      expect(fetchCount).toBe(1);
    });
    expect(controller.state.value).toBe('downloading');

    // Second forceRefresh download aborts firstDownload mid-fetch; firstDownload's rejection must not clobber secondDownload
    const secondDownload = controller.download({ forceRefresh: true });
    expect(await firstDownload).toBe(false);
    expect(await secondDownload).toBe(true);
    expect(controller.state.value).toBe('ready');
    expect(controller.progress.value).toBe(100);
  });

  it('transitions from ready back to idle/offline-uncached when a cached asset is evicted in the same tab', async () => {
    let offline = false;
    const { cacheStorage, store } = createMemoryCacheStorage();
    store.set(
      '/assets/model.onnx',
      new Response(new Uint8Array(4096).fill(1), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );

    let controller!: UseHeavyAssetsController;
    const Host = defineComponent({
      setup() {
        controller = useHeavyAssets(DESCRIPTORS, {
          cacheStorage,
          isOffline: () => offline,
        });
        return () => h('div', controller.state.value);
      },
    });
    render(Host);

    await waitFor(() => {
      expect(controller.state.value).toBe('ready');
    });

    store.delete('/assets/model.onnx');
    offline = true;
    const { notifyAssetCacheChanged } = await import('@tools/core');
    notifyAssetCacheChanged('/assets/model.onnx');

    await waitFor(() => {
      expect(controller.state.value).toBe('offline-uncached');
    });
  });

  it('ensureReady downloads uncached assets and handleError classifies WorkerRunnerError heavy-asset codes', async () => {
    const { WorkerRunnerError } = await import('@tools/core');
    const { cacheStorage } = createMemoryCacheStorage();
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      return new Response(new Uint8Array(64).fill(7), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    });

    let offline = false;
    let controller!: UseHeavyAssetsController;
    const Host = defineComponent({
      setup() {
        controller = useHeavyAssets(DESCRIPTORS, {
          cacheStorage,
          fetchImpl,
          checkOnMount: false,
          isOffline: () => offline,
        });
        return () => h('div', controller.state.value);
      },
    });
    render(Host);

    expect(await controller.ensureReady()).toBe(true);
    expect(controller.state.value).toBe('ready');
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // WorkerRunnerError with OFFLINE_UNCACHED moves state to offline-uncached
    expect(
      controller.handleError(
        new WorkerRunnerError('WORKER_RUNTIME_ERROR', 'Model missing offline', 'OFFLINE_UNCACHED'),
      ),
    ).toBe(true);
    expect(controller.state.value).toBe('offline-uncached');

    // Online NETWORK_ERROR moves state to error; non-asset error returns false
    expect(
      controller.handleError(
        new WorkerRunnerError('WORKER_RUNTIME_ERROR', 'CDN unavailable', 'NETWORK_ERROR'),
      ),
    ).toBe(true);
    expect(controller.state.value).toBe('error');
    expect(controller.errorMessage.value).toBe('CDN unavailable');

    offline = true;
    expect(
      controller.handleError(
        new WorkerRunnerError('WORKER_RUNTIME_ERROR', 'Unrelated failure', 'OTHER'),
      ),
    ).toBe(false);
  });
});
