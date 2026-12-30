import { computed, getCurrentInstance, ref, type App } from 'vue';
import {
  HEAVY_ASSET_CACHE_NAME,
  HeavyAssetLoadError,
  TOOL_PAGES_CACHE_NAME,
  cacheValidatedAsset,
  isValidCachedAssetResponse,
  parseOfflineAssetsManifest,
  serializeOfflineAssetsManifest,
  subscribeAssetCacheChanges,
  type HeavyToolOfflineEntry,
  type OfflineAssetEntry,
  type OfflineAssetsManifest,
  type ToolOfflineEntry,
} from '@tools/core';

export {
  TOOL_PAGES_CACHE_NAME,
  parseOfflineAssetsManifest,
  serializeOfflineAssetsManifest,
  type HeavyToolOfflineEntry,
  type OfflineAssetEntry,
  type OfflineAssetsManifest,
  type ToolOfflineEntry,
};

export const OFFLINE_MANIFEST_URL = '/offline-assets.json';
export type OfflineTierState = 'idle' | 'running' | 'ready' | 'error' | 'cancelled';
export type ToolOfflineProgress = Readonly<{
  state: OfflineTierState;
  done: number;
  total: number;
}>;
export type WarmupProgress = Readonly<{
  completed: number;
  total: number;
  completedBytes: number;
  totalBytes: number;
}>;
export type WarmupOptions = Readonly<{
  signal?: AbortSignal;
  onProgress?: (progress: WarmupProgress) => void;
  cacheStorage?: CacheStorage;
  fetchImpl?: typeof fetch;
}>;
export type StandardWarmupOptions = WarmupOptions & Readonly<{ manifest?: OfflineAssetsManifest }>;
export type ToolWarmupResult = Readonly<{ cachedCount: number; totalBytes: number }>;
export type StandardWarmupResult = ToolWarmupResult &
  Readonly<{ standardToolCount: number; manifest: OfflineAssetsManifest }>;
export type CreateOfflineStoreOptions = Readonly<{
  cacheStorage?: CacheStorage;
  fetchImpl?: typeof fetch;
  isOffline?: () => boolean;
  attachListeners?: boolean;
}>;
export type OfflineStore = ReturnType<typeof createOfflineStore>['store'];

const IDLE_PROGRESS: ToolOfflineProgress = { state: 'idle', done: 0, total: 0 };
const defaultIsOffline = (): boolean => typeof navigator !== 'undefined' && !navigator.onLine;
const getOptionalCaches = (override?: CacheStorage): CacheStorage | null =>
  override ?? (typeof caches !== 'undefined' ? caches : null);

function requireCaches(override?: CacheStorage): CacheStorage {
  const cs = getOptionalCaches(override);
  if (!cs) throw new Error('Cache Storage is not available in this browser context.');
  return cs;
}

const openCaches = (cs: CacheStorage): Promise<[Cache, Cache]> =>
  Promise.all([cs.open(TOOL_PAGES_CACHE_NAME), cs.open(HEAVY_ASSET_CACHE_NAME)]);

const isAbortError = (error: unknown): boolean =>
  (error instanceof DOMException && error.name === 'AbortError') ||
  (error instanceof HeavyAssetLoadError && error.code === 'ABORTED');

const isHtmlContentType = (headers: Headers): boolean =>
  (headers.get('content-type') ?? '').trim().toLowerCase().startsWith('text/html');

export const isValidCachedPageResponse = (response: Response | undefined): boolean =>
  Boolean(response && response.ok && !response.redirected && isHtmlContentType(response.headers));

async function readCachedManifest(cs: CacheStorage | null): Promise<OfflineAssetsManifest | null> {
  if (!cs) return null;
  try {
    const cached = await (await cs.open(TOOL_PAGES_CACHE_NAME)).match(OFFLINE_MANIFEST_URL);
    if (!cached?.ok || cached.redirected || isHtmlContentType(cached.headers)) return null;
    return parseOfflineAssetsManifest(await cached.json());
  } catch {
    return null;
  }
}

export async function fetchOfflineAssetsManifest(
  options: Readonly<{
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    cacheStorage?: CacheStorage;
    isOffline?: () => boolean;
  }> = {},
): Promise<OfflineAssetsManifest> {
  const cs = getOptionalCaches(options.cacheStorage);
  if ((options.isOffline ?? defaultIsOffline)()) {
    const cached = await readCachedManifest(cs);
    if (cached) return cached;
    throw new HeavyAssetLoadError(
      'OFFLINE_UNCACHED',
      'Offline asset list is not cached yet. Connect online once.',
    );
  }
  try {
    const res = await (options.fetchImpl ?? globalThis.fetch)(OFFLINE_MANIFEST_URL, {
      cache: 'no-cache',
      signal: options.signal,
    });
    if (!res.ok || res.redirected || isHtmlContentType(res.headers)) {
      throw new Error('Could not load offline asset list.');
    }
    const manifest = parseOfflineAssetsManifest(await res.json());
    if (cs) {
      const resp = new Response(JSON.stringify(serializeOfflineAssetsManifest(manifest)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
      await cs
        .open(TOOL_PAGES_CACHE_NAME)
        .then((c) => c.put(OFFLINE_MANIFEST_URL, resp))
        .catch(() => {});
    }
    return manifest;
  } catch (error: unknown) {
    if (options.signal?.aborted || isAbortError(error)) throw error;
    const cached = await readCachedManifest(cs);
    if (cached) return cached;
    throw error;
  }
}

export const getAllManifestTools = (m: OfflineAssetsManifest): readonly ToolOfflineEntry[] => [
  ...m.standard.tools,
  ...m.heavy,
];

export function findManifestToolById(
  manifest: OfflineAssetsManifest,
  toolId: string,
): ToolOfflineEntry | null {
  const normalized = toolId.replace(/^\/+|\/+$/g, '');
  return getAllManifestTools(manifest).find((entry) => entry.toolId === normalized) ?? null;
}

export async function getCachedToolIds(
  tools: readonly ToolOfflineEntry[],
  options: Readonly<{ cacheStorage?: CacheStorage }> = {},
): Promise<ReadonlySet<string>> {
  const cs = getOptionalCaches(options.cacheStorage);
  if (!tools.length || !cs) return new Set();
  try {
    const [pagesCache, assetsCache] = await openCaches(cs);
    const routes = [...new Set(tools.map((t) => t.route))];
    const assets = [...new Set(tools.flatMap((t) => t.assets.map((a) => a.url)))];
    const [routeHits, assetHits] = await Promise.all([
      Promise.all(
        routes.map(async (r) => {
          const hit = await pagesCache.match(r);
          if (!hit) return null;
          if (!isValidCachedPageResponse(hit) || (await hit.arrayBuffer()).byteLength === 0) {
            await pagesCache.delete(r).catch(() => false);
            return null;
          }
          return r;
        }),
      ),
      Promise.all(
        assets.map(async (u) =>
          isValidCachedAssetResponse(await assetsCache.match(u)) ? u : null,
        ),
      ),
    ]);
    const validRoutes = new Set(routeHits);
    const validAssets = new Set(assetHits);
    return new Set(
      tools
        .filter((t) => validRoutes.has(t.route) && t.assets.every((a) => validAssets.has(a.url)))
        .map((t) => t.toolId),
    );
  } catch {
    return new Set();
  }
}

async function warmEntries(
  routes: readonly string[],
  assets: readonly OfflineAssetEntry[],
  { cacheStorage, fetchImpl = globalThis.fetch, signal, onProgress }: WarmupOptions,
): Promise<ToolWarmupResult> {
  const [pagesCache, assetsCache] = await openCaches(requireCaches(cacheStorage));
  const uniqueRoutes = [...new Set(routes)];
  const uniqueAssets = [...new Map(assets.map((a) => [a.url, a])).values()];
  const total = uniqueRoutes.length + uniqueAssets.length;
  const totalBytes = uniqueAssets.reduce((sum, a) => sum + a.bytes, 0);
  let completed = 0;
  let completedBytes = 0;
  const report = () => onProgress?.({ completed, total, completedBytes, totalBytes });
  report();

  for (const url of uniqueRoutes) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const res = await fetchImpl(url, { cache: 'no-cache', signal });
    if (!isValidCachedPageResponse(res)) throw new Error(`Failed to download ${url}`);
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength === 0) throw new Error(`Failed to download ${url}: empty response`);
    const headers = new Headers(res.headers);
    headers.delete('content-encoding');
    headers.delete('content-length');
    await pagesCache.put(
      url,
      new Response(bytes, { status: res.status, statusText: res.statusText, headers }),
    );
    completed += 1;
    report();
  }
  for (const asset of uniqueAssets) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    await cacheValidatedAsset(assetsCache, asset.url, {
      fetchImpl,
      signal,
      isOffline: () => false,
    });
    completed += 1;
    completedBytes += asset.bytes;
    report();
  }
  return { cachedCount: total, totalBytes };
}

export async function warmUpStandardTools(
  options: StandardWarmupOptions = {},
): Promise<StandardWarmupResult> {
  const cacheStorage = requireCaches(options.cacheStorage);
  const manifest =
    options.manifest ??
    (await fetchOfflineAssetsManifest({
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      cacheStorage,
    }));
  const { cachedCount } = await warmEntries(manifest.standard.routes, manifest.standard.assets, {
    ...options,
    cacheStorage,
  });
  return {
    cachedCount,
    standardToolCount: manifest.standard.routes.length,
    totalBytes: manifest.standard.totalBytes,
    manifest,
  };
}

export async function warmUpTool(
  tool: ToolOfflineEntry,
  options: WarmupOptions = {},
): Promise<ToolWarmupResult> {
  const { cachedCount } = await warmEntries([tool.route], tool.assets, options);
  return { cachedCount, totalBytes: tool.totalBytes };
}

export const warmUpAllHeavyTools = (
  tools: readonly HeavyToolOfflineEntry[],
  options: WarmupOptions = {},
): Promise<ToolWarmupResult> =>
  warmEntries(
    tools.map((t) => t.route),
    tools.flatMap((t) => t.assets),
    options,
  );

export function createOfflineStore(options: CreateOfflineStoreOptions = {}) {
  const isOfflinePort = options.isOffline ?? defaultIsOffline;
  const ports = { cacheStorage: options.cacheStorage, fetchImpl: options.fetchImpl };
  const manifest = ref<OfflineAssetsManifest | null>(null);
  const manifestState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const isOnline = ref(!isOfflinePort());
  const toolStates = ref<Readonly<Record<string, ToolOfflineProgress>>>({});

  let loadPromise: Promise<OfflineAssetsManifest | null> | null = null;
  let disposed = false;
  let activeStoreDownloads = 0;
  let inspectInFlight: Promise<void> | null = null;
  let inspectPending = false;
  const isDisposed = (): boolean => disposed;
  const hasPendingInspect = (): boolean => inspectPending;
  const abortCtrls = new Map<string, AbortController>();

  const standardTools = computed<readonly ToolOfflineEntry[]>(
    () => manifest.value?.standard.tools ?? [],
  );
  const heavyTools = computed<readonly HeavyToolOfflineEntry[]>(() => manifest.value?.heavy ?? []);
  const standardToolCount = computed(() => manifest.value?.standard.routes.length ?? 0);
  const standardTotalBytes = computed(() => manifest.value?.standard.totalBytes ?? 0);
  const heavyTotalBytes = computed(() => heavyTools.value.reduce((s, e) => s + e.totalBytes, 0));
  const areAllReady = (tools: readonly ToolOfflineEntry[]): boolean =>
    tools.length > 0 && tools.every((e) => toolStates.value[e.toolId]?.state === 'ready');
  const allStandardReady = computed(() => areAllReady(standardTools.value));
  const allHeavyReady = computed(() => areAllReady(heavyTools.value));

  const setTool = (toolId: string, state: OfflineTierState, done = 0, total = 0): void => {
    toolStates.value = { ...toolStates.value, [toolId]: { state, done, total } };
  };
  const getToolEntry = (toolId: string): ToolOfflineEntry | null =>
    manifest.value ? findManifestToolById(manifest.value, toolId) : null;
  const getToolState = (toolId: string): ToolOfflineProgress =>
    toolStates.value[toolId] ?? IDLE_PROGRESS;

  function markToolsReady(tools: readonly ToolOfflineEntry[]): void {
    const updates: Record<string, ToolOfflineProgress> = { ...toolStates.value };
    for (const t of tools) {
      const total = t.assets.length + 1;
      updates[t.toolId] = { state: 'ready', done: total, total };
    }
    toolStates.value = updates;
  }

  async function runTracked<T>(key: string, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    abortCtrls.get(key)?.abort();
    const ctrl = new AbortController();
    abortCtrls.set(key, ctrl);
    activeStoreDownloads += 1;
    try {
      return await task(ctrl.signal);
    } finally {
      activeStoreDownloads -= 1;
      if (abortCtrls.get(key) === ctrl) abortCtrls.delete(key);
    }
  }

  function createTier(key: string) {
    const state = ref<OfflineTierState>('idle');
    const done = ref(0);
    const total = ref(0);
    const run = async (
      task: (
        signal: AbortSignal,
        onProgress: (p: WarmupProgress) => void,
      ) => Promise<readonly ToolOfflineEntry[]>,
    ): Promise<void> => {
      state.value = 'running';
      done.value = 0;
      total.value = 0;
      try {
        markToolsReady(
          await runTracked(key, (signal) =>
            task(signal, (p) => {
              done.value = p.completed;
              total.value = p.total;
            }),
          ),
        );
        state.value = 'ready';
      } catch (error: unknown) {
        state.value = isAbortError(error) ? 'cancelled' : 'error';
      }
    };
    return { state, done, total, run, cancel: () => abortCtrls.get(key)?.abort() };
  }

  const std = createTier('tier:standard');
  const heavy = createTier('tier:heavy');

  async function inspectCachedTools(loaded: OfflineAssetsManifest): Promise<void> {
    if (isDisposed()) return;
    if (inspectInFlight) {
      inspectPending = true;
      await inspectInFlight;
      return;
    }
    inspectInFlight = (async () => {
      try {
        let target: OfflineAssetsManifest | null = loaded;
        while (target && !isDisposed()) {
          inspectPending = false;
          const allTools = getAllManifestTools(target);
          if (allTools.length) {
            const cachedIds = await getCachedToolIds(allTools, ports);
            if (isDisposed()) return;
            let changed = false;
            const next: Record<string, ToolOfflineProgress> = { ...toolStates.value };
            for (const { toolId, assets } of allTools) {
              const cur = toolStates.value[toolId];
              if (cur?.state === 'running') continue;
              const total = assets.length + 1;
              const desired = cachedIds.has(toolId)
                ? ({ state: 'ready', done: total, total } as const)
                : cur?.state === 'ready'
                  ? IDLE_PROGRESS
                  : null;
              if (
                desired &&
                (cur?.state !== desired.state ||
                  cur.done !== desired.done ||
                  cur.total !== desired.total)
              ) {
                next[toolId] = desired;
                changed = true;
              }
            }
            if (changed) toolStates.value = next;
            if (std.state.value === 'idle' && allStandardReady.value) std.state.value = 'ready';
            else if (std.state.value === 'ready' && !allStandardReady.value)
              std.state.value = 'idle';
          }
          target = hasPendingInspect() ? (manifest.value ?? loaded) : null;
        }
      } finally {
        inspectInFlight = null;
      }
    })();
    await inspectInFlight;
  }

  async function loadManifest(signal?: AbortSignal): Promise<OfflineAssetsManifest> {
    const loaded = await fetchOfflineAssetsManifest({ ...ports, signal, isOffline: isOfflinePort });
    manifest.value = loaded;
    manifestState.value = 'ready';
    return loaded;
  }

  async function ensureLoaded(): Promise<OfflineAssetsManifest | null> {
    if (manifest.value) return manifest.value;
    if (loadPromise) return loadPromise;
    manifestState.value = 'loading';
    loadPromise = (async () => {
      try {
        const loaded = await loadManifest();
        await inspectCachedTools(loaded);
        return loaded;
      } catch {
        manifestState.value = isOnline.value ? 'error' : 'idle';
        return null;
      } finally {
        loadPromise = null;
      }
    })();
    return loadPromise;
  }

  async function downloadTool(toolId: string): Promise<void> {
    const loaded = manifest.value ?? (await ensureLoaded());
    if (!loaded) {
      setTool(toolId, 'error');
      return;
    }
    const tool = findManifestToolById(loaded, toolId);
    if (!tool) return;
    setTool(toolId, 'running', 0, tool.assets.length + 1);
    try {
      await runTracked(`tool:${toolId}`, (signal) =>
        warmUpTool(tool, {
          ...ports,
          signal,
          onProgress: ({ completed, total }) => setTool(toolId, 'running', completed, total),
        }),
      );
      markToolsReady([tool]);
      if (allStandardReady.value) std.state.value = 'ready';
    } catch (error: unknown) {
      setTool(toolId, isAbortError(error) ? 'cancelled' : 'error');
    }
  }

  const downloadAllStandard = (): Promise<void> =>
    std.run(async (signal, onProgress) => {
      const loaded = manifest.value ?? (await loadManifest(signal));
      const inspectPromise = inspectCachedTools(loaded);
      await warmUpStandardTools({ ...ports, manifest: loaded, signal, onProgress });
      await inspectPromise;
      return loaded.standard.tools;
    });

  const downloadAllHeavy = async (): Promise<void> => {
    const targets = (manifest.value ?? (await ensureLoaded()))?.heavy ?? [];
    if (!targets.length) return;
    await heavy.run(async (signal, onProgress) => {
      await warmUpAllHeavyTools(targets, { ...ports, signal, onProgress });
      return targets;
    });
  };

  const cancelAll = (): void => {
    for (const ctrl of abortCtrls.values()) ctrl.abort();
    abortCtrls.clear();
  };

  const cleanups: (() => void)[] = [];
  if (typeof window !== 'undefined' && options.attachListeners !== false) {
    cleanups.push(
      subscribeAssetCacheChanges(() => {
        if (activeStoreDownloads === 0 && manifest.value) void inspectCachedTools(manifest.value);
      }),
    );
    const on = (type: string, fn: () => void) => {
      window.addEventListener(type, fn);
      cleanups.push(() => window.removeEventListener(type, fn));
    };
    on('online', () => {
      isOnline.value = true;
      if (!manifest.value) void ensureLoaded();
    });
    on('offline', () => {
      isOnline.value = false;
    });
    on('pagehide', () => {
      disposed = true;
      cancelAll();
    });
    on('pageshow', () => {
      if (!disposed) return;
      disposed = false;
      if (manifest.value) void inspectCachedTools(manifest.value);
    });
  }

  return {
    store: {
      manifest,
      manifestState,
      isOnline,
      standardState: std.state,
      standardDone: std.done,
      standardTotal: std.total,
      bulkHeavyState: heavy.state,
      bulkHeavyDone: heavy.done,
      bulkHeavyTotal: heavy.total,
      toolStates,
      standardTools,
      heavyTools,
      standardToolCount,
      standardTotalBytes,
      heavyTotalBytes,
      allStandardReady,
      allHeavyReady,
      ensureLoaded,
      getToolEntry,
      getToolState,
      downloadTool,
      cancelTool: (toolId: string) => abortCtrls.get(`tool:${toolId}`)?.abort(),
      downloadAllStandard,
      cancelAllStandard: std.cancel,
      downloadAllHeavy,
      cancelAllHeavy: heavy.cancel,
      cancelAll,
    },
    cleanup: (): void => {
      disposed = true;
      cancelAll();
      for (const fn of cleanups.splice(0)) fn();
    },
  };
}

const storesByApp = new WeakMap<App, OfflineStore>();

export function useOfflineStore(): OfflineStore {
  const app = getCurrentInstance()?.appContext.app;
  if (!app) return createOfflineStore({ attachListeners: false }).store;
  const existing = storesByApp.get(app);
  if (existing) return existing;
  const { store, cleanup } = createOfflineStore();
  storesByApp.set(app, store);
  app.onUnmount(cleanup);
  return store;
}
