import { computed, getCurrentInstance, ref, type App, type ComputedRef, type Ref } from 'vue';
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

export interface ToolOfflineProgress {
  readonly state: OfflineTierState;
  readonly done: number;
  readonly total: number;
}

export interface WarmupProgress {
  readonly completed: number;
  readonly total: number;
  readonly completedBytes: number;
  readonly totalBytes: number;
}

export interface WarmupOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: WarmupProgress) => void;
  readonly cacheStorage?: CacheStorage;
  readonly fetchImpl?: typeof fetch;
}

export interface StandardWarmupOptions extends WarmupOptions {
  readonly manifest?: OfflineAssetsManifest;
}

export interface StandardWarmupResult {
  readonly cachedCount: number;
  readonly standardToolCount: number;
  readonly totalBytes: number;
  readonly manifest: OfflineAssetsManifest;
}

export interface ToolWarmupResult {
  readonly cachedCount: number;
  readonly totalBytes: number;
}

export interface CreateOfflineStoreOptions {
  readonly cacheStorage?: CacheStorage;
  readonly fetchImpl?: typeof fetch;
  readonly isOffline?: () => boolean;
  readonly attachListeners?: boolean;
}

export interface OfflineStore {
  readonly manifest: Ref<OfflineAssetsManifest | null>;
  readonly manifestState: Ref<'idle' | 'loading' | 'ready' | 'error'>;
  readonly isOnline: Ref<boolean>;
  readonly standardState: Ref<OfflineTierState>;
  readonly standardDone: Ref<number>;
  readonly standardTotal: Ref<number>;
  readonly bulkHeavyState: Ref<OfflineTierState>;
  readonly bulkHeavyDone: Ref<number>;
  readonly bulkHeavyTotal: Ref<number>;
  readonly toolStates: Ref<Readonly<Record<string, ToolOfflineProgress>>>;
  readonly standardTools: ComputedRef<readonly ToolOfflineEntry[]>;
  readonly heavyTools: ComputedRef<readonly HeavyToolOfflineEntry[]>;
  readonly standardToolCount: ComputedRef<number>;
  readonly standardTotalBytes: ComputedRef<number>;
  readonly heavyTotalBytes: ComputedRef<number>;
  readonly allStandardReady: ComputedRef<boolean>;
  readonly allHeavyReady: ComputedRef<boolean>;
  readonly ensureLoaded: () => Promise<OfflineAssetsManifest | null>;
  readonly getToolEntry: (toolId: string) => ToolOfflineEntry | null;
  readonly getToolState: (toolId: string) => ToolOfflineProgress;
  readonly downloadTool: (toolId: string) => Promise<void>;
  readonly cancelTool: (toolId: string) => void;
  readonly downloadAllStandard: () => Promise<void>;
  readonly cancelAllStandard: () => void;
  readonly downloadAllHeavy: () => Promise<void>;
  readonly cancelAllHeavy: () => void;
  readonly cancelAll: () => void;
}

function defaultIsOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

function resolveOptionalCaches(override?: CacheStorage): CacheStorage | null {
  if (override) return override;
  return typeof caches !== 'undefined' ? caches : null;
}

function resolveCaches(override?: CacheStorage): CacheStorage {
  if (override) return override;
  if (typeof caches === 'undefined') {
    throw new Error('Cache Storage is not available in this browser context.');
  }
  return caches;
}

function isHtmlContentType(headers: Headers): boolean {
  const contentType = (headers.get('content-type') ?? '').trim().toLowerCase();
  return contentType.startsWith('text/html');
}

export function isValidCachedPageResponse(response: Response | undefined): boolean {
  return Boolean(
    response && response.ok && !response.redirected && isHtmlContentType(response.headers),
  );
}

async function readCachedManifest(
  cacheStorage: CacheStorage | null,
): Promise<OfflineAssetsManifest | null> {
  if (!cacheStorage) return null;
  try {
    const pagesCache = await cacheStorage.open(TOOL_PAGES_CACHE_NAME);
    const cached = await pagesCache.match(OFFLINE_MANIFEST_URL);
    if (!cached || !cached.ok || cached.redirected || isHtmlContentType(cached.headers)) {
      return null;
    }
    return parseOfflineAssetsManifest(await cached.json());
  } catch {
    // Legacy v2 or corrupt entries are treated as stale and refreshed when online.
    return null;
  }
}

async function storeCachedManifest(
  cacheStorage: CacheStorage | null,
  manifest: OfflineAssetsManifest,
): Promise<void> {
  if (!cacheStorage) return;
  try {
    const pagesCache = await cacheStorage.open(TOOL_PAGES_CACHE_NAME);
    const serialized = serializeOfflineAssetsManifest(manifest);
    await pagesCache.put(
      OFFLINE_MANIFEST_URL,
      new Response(JSON.stringify(serialized), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  } catch {
    // Ignore Cache Storage errors in restricted browsing contexts.
  }
}

export async function fetchOfflineAssetsManifest(
  options: {
    readonly signal?: AbortSignal;
    readonly fetchImpl?: typeof fetch;
    readonly cacheStorage?: CacheStorage;
    readonly isOffline?: () => boolean;
  } = {},
): Promise<OfflineAssetsManifest> {
  const cacheStorage = resolveOptionalCaches(options.cacheStorage);
  const isOffline = options.isOffline ?? defaultIsOffline;

  if (isOffline()) {
    const cached = await readCachedManifest(cacheStorage);
    if (cached) return cached;
    throw new HeavyAssetLoadError(
      'OFFLINE_UNCACHED',
      'Offline asset list is not cached yet. Connect online once.',
    );
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  try {
    const manifestResp = await fetchImpl(OFFLINE_MANIFEST_URL, {
      cache: 'no-cache',
      signal: options.signal,
    });
    if (!manifestResp.ok || manifestResp.redirected || isHtmlContentType(manifestResp.headers)) {
      throw new Error('Could not load offline asset list.');
    }
    const manifest = parseOfflineAssetsManifest(await manifestResp.json());
    await storeCachedManifest(cacheStorage, manifest);
    return manifest;
  } catch (error: unknown) {
    if (options.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw error;
    }
    const cached = await readCachedManifest(cacheStorage);
    if (cached) return cached;
    throw error;
  }
}

export function getAllManifestTools(manifest: OfflineAssetsManifest): readonly ToolOfflineEntry[] {
  return [...manifest.standard.tools, ...manifest.heavy];
}

export function findManifestToolById(
  manifest: OfflineAssetsManifest,
  toolId: string,
): ToolOfflineEntry | null {
  const normalized = toolId.replace(/^\/+|\/+$/g, '');
  return (
    manifest.standard.tools.find((entry) => entry.toolId === normalized) ??
    manifest.heavy.find((entry) => entry.toolId === normalized) ??
    null
  );
}

/**
 * Validates each unique route and asset `Response` once per refresh using `@tools/core`'s single
 * `isValidCachedAssetResponse` rule so poisoned HTML fallbacks never falsely mark a Tool ready.
 */
export async function getCachedToolIds(
  tools: readonly ToolOfflineEntry[],
  options: {
    readonly cacheStorage?: CacheStorage;
  } = {},
): Promise<ReadonlySet<string>> {
  const cachedIds = new Set<string>();
  if (tools.length === 0) return cachedIds;
  const cacheStorage = resolveOptionalCaches(options.cacheStorage);
  if (!cacheStorage) return cachedIds;

  try {
    const [pagesCache, assetsCache] = await Promise.all([
      cacheStorage.open(TOOL_PAGES_CACHE_NAME),
      cacheStorage.open(HEAVY_ASSET_CACHE_NAME),
    ]);

    const uniqueRoutes = new Set<string>();
    const uniqueAssets = new Set<string>();
    for (const tool of tools) {
      uniqueRoutes.add(tool.route);
      for (const asset of tool.assets) {
        uniqueAssets.add(asset.url);
      }
    }

    const validRoutes = new Set<string>();
    await Promise.all(
      [...uniqueRoutes].map(async (route) => {
        const hit = await pagesCache.match(route);
        if (!hit) return;
        if (!isValidCachedPageResponse(hit)) {
          await pagesCache.delete(route).catch(() => false);
          return;
        }
        const bytes = await hit.arrayBuffer();
        if (bytes.byteLength === 0) {
          await pagesCache.delete(route).catch(() => false);
          return;
        }
        validRoutes.add(route);
      }),
    );

    const validAssets = new Set<string>();
    await Promise.all(
      [...uniqueAssets].map(async (url) => {
        const hit = await assetsCache.match(url);
        if (isValidCachedAssetResponse(hit)) {
          validAssets.add(url);
        }
      }),
    );

    for (const tool of tools) {
      if (!validRoutes.has(tool.route)) continue;
      if (tool.assets.every((asset) => validAssets.has(asset.url))) {
        cachedIds.add(tool.toolId);
      }
    }
  } catch {
    // Ignore Cache Storage errors in restricted contexts or during page teardown.
  }

  return cachedIds;
}

interface CacheQueueItem {
  readonly url: string;
  readonly bytes: number;
  readonly cache: Cache;
  readonly kind: 'page' | 'asset';
}

async function warmCacheQueue(
  queue: readonly CacheQueueItem[],
  options: WarmupOptions,
): Promise<{ readonly cachedCount: number; readonly totalBytes: number }> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const total = queue.length;
  const totalBytes = queue.reduce((sum, item) => sum + item.bytes, 0);
  let completed = 0;
  let completedBytes = 0;
  options.onProgress?.({ completed, total, completedBytes, totalBytes });

  for (const entry of queue) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (entry.kind === 'page') {
      const response = await fetchImpl(entry.url, {
        cache: 'no-cache',
        signal: options.signal,
      });
      if (!isValidCachedPageResponse(response)) {
        throw new Error(`Failed to download ${entry.url}`);
      }
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength === 0) {
        throw new Error(`Failed to download ${entry.url}: empty response`);
      }
      const headers = new Headers(response.headers);
      headers.delete('content-encoding');
      headers.delete('content-length');
      await entry.cache.put(
        entry.url,
        new Response(bytes, {
          status: response.status,
          statusText: response.statusText,
          headers,
        }),
      );
    } else {
      await cacheValidatedAsset(entry.cache, entry.url, {
        fetchImpl,
        signal: options.signal,
        isOffline: () => false,
      });
    }
    completed += 1;
    completedBytes += entry.bytes;
    options.onProgress?.({ completed, total, completedBytes, totalBytes });
  }

  return { cachedCount: total, totalBytes };
}

/**
 * Fetches and populates Cache Storage for Standard Tools (<= 2 MB raw on-demand
 * binary/model assets per Tool). Never fetches Heavy Assets and never calls
 * `navigator.storage.persist()`.
 */
export async function warmUpStandardTools(
  options: StandardWarmupOptions = {},
): Promise<StandardWarmupResult> {
  const cacheStorage = resolveCaches(options.cacheStorage);
  const manifest =
    options.manifest ??
    (await fetchOfflineAssetsManifest({
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      cacheStorage,
    }));

  const [pagesCache, assetsCache] = await Promise.all([
    cacheStorage.open(TOOL_PAGES_CACHE_NAME),
    cacheStorage.open(HEAVY_ASSET_CACHE_NAME),
  ]);

  const queue: CacheQueueItem[] = [
    ...manifest.standard.routes.map((url) => ({
      url,
      bytes: 0,
      cache: pagesCache,
      kind: 'page' as const,
    })),
    ...manifest.standard.assets.map((asset) => ({
      url: asset.url,
      bytes: asset.bytes,
      cache: assetsCache,
      kind: 'asset' as const,
    })),
  ];

  const { cachedCount } = await warmCacheQueue(queue, options);
  return {
    cachedCount,
    standardToolCount: manifest.standard.routes.length,
    totalBytes: manifest.standard.totalBytes,
    manifest,
  };
}

/**
 * Fetches and populates Cache Storage for a single Tool (Standard or Heavy).
 */
export async function warmUpTool(
  tool: ToolOfflineEntry,
  options: WarmupOptions = {},
): Promise<ToolWarmupResult> {
  const cacheStorage = resolveCaches(options.cacheStorage);
  const [pagesCache, assetsCache] = await Promise.all([
    cacheStorage.open(TOOL_PAGES_CACHE_NAME),
    cacheStorage.open(HEAVY_ASSET_CACHE_NAME),
  ]);

  const queue: CacheQueueItem[] = [
    { url: tool.route, bytes: 0, cache: pagesCache, kind: 'page' },
    ...tool.assets.map((asset) => ({
      url: asset.url,
      bytes: asset.bytes,
      cache: assetsCache,
      kind: 'asset' as const,
    })),
  ];

  const { cachedCount } = await warmCacheQueue(queue, options);
  return { cachedCount, totalBytes: tool.totalBytes };
}

/**
 * Fetches and populates Cache Storage for all explicitly opted-in Heavy Asset Tools.
 */
export async function warmUpAllHeavyTools(
  tools: readonly HeavyToolOfflineEntry[],
  options: WarmupOptions = {},
): Promise<ToolWarmupResult> {
  const cacheStorage = resolveCaches(options.cacheStorage);
  const [pagesCache, assetsCache] = await Promise.all([
    cacheStorage.open(TOOL_PAGES_CACHE_NAME),
    cacheStorage.open(HEAVY_ASSET_CACHE_NAME),
  ]);

  const seenRoutes = new Set<string>();
  const seenAssets = new Set<string>();
  const queue: CacheQueueItem[] = [];

  for (const tool of tools) {
    if (!seenRoutes.has(tool.route)) {
      seenRoutes.add(tool.route);
      queue.push({ url: tool.route, bytes: 0, cache: pagesCache, kind: 'page' });
    }
    for (const asset of tool.assets) {
      if (!seenAssets.has(asset.url)) {
        seenAssets.add(asset.url);
        queue.push({ url: asset.url, bytes: asset.bytes, cache: assetsCache, kind: 'asset' });
      }
    }
  }

  return warmCacheQueue(queue, options);
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof HeavyAssetLoadError && error.code === 'ABORTED')
  );
}

const IDLE_PROGRESS: ToolOfflineProgress = { state: 'idle', done: 0, total: 0 };

/**
 * Creates an app-scoped reactive offline cache & manifest controller with injectable
 * storage/fetch/connectivity ports and same-tab synchronization with `useHeavyAssets`.
 */
export function createOfflineStore(options: CreateOfflineStoreOptions = {}): {
  readonly store: OfflineStore;
  readonly cleanup: () => void;
} {
  const isOfflinePort = options.isOffline ?? defaultIsOffline;
  const manifest = ref<OfflineAssetsManifest | null>(null);
  const manifestState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const isOnline = ref<boolean>(!isOfflinePort());
  const standardState = ref<OfflineTierState>('idle');
  const standardDone = ref<number>(0);
  const standardTotal = ref<number>(0);
  const bulkHeavyState = ref<OfflineTierState>('idle');
  const bulkHeavyDone = ref<number>(0);
  const bulkHeavyTotal = ref<number>(0);
  const toolStates = ref<Record<string, ToolOfflineProgress>>({});

  let loadPromise: Promise<OfflineAssetsManifest | null> | null = null;
  let standardAbortCtrl: AbortController | null = null;
  let bulkHeavyAbortCtrl: AbortController | null = null;
  let disposed = false;
  let activeStoreDownloads = 0;
  let inspectInFlight: Promise<void> | null = null;
  let inspectPending = false;
  const isDisposed = (): boolean => disposed;
  const toolAbortCtrls = new Map<string, AbortController>();

  const standardTools = computed<readonly ToolOfflineEntry[]>(
    () => manifest.value?.standard.tools ?? [],
  );
  const heavyTools = computed<readonly HeavyToolOfflineEntry[]>(() => manifest.value?.heavy ?? []);
  const standardToolCount = computed<number>(() => manifest.value?.standard.routes.length ?? 0);
  const standardTotalBytes = computed<number>(() => manifest.value?.standard.totalBytes ?? 0);
  const heavyTotalBytes = computed<number>(() =>
    heavyTools.value.reduce((sum, entry) => sum + entry.totalBytes, 0),
  );
  const allStandardReady = computed<boolean>(
    () =>
      standardTools.value.length > 0 &&
      standardTools.value.every((entry) => toolStates.value[entry.toolId]?.state === 'ready'),
  );
  const allHeavyReady = computed<boolean>(
    () =>
      heavyTools.value.length > 0 &&
      heavyTools.value.every((entry) => toolStates.value[entry.toolId]?.state === 'ready'),
  );

  function setToolState(toolId: string, next: ToolOfflineProgress): void {
    toolStates.value = { ...toolStates.value, [toolId]: next };
  }

  function getToolEntry(toolId: string): ToolOfflineEntry | null {
    return manifest.value ? findManifestToolById(manifest.value, toolId) : null;
  }

  function getToolState(toolId: string): ToolOfflineProgress {
    return toolStates.value[toolId] ?? IDLE_PROGRESS;
  }

  async function runInspectCachedTools(loaded: OfflineAssetsManifest): Promise<void> {
    if (isDisposed()) return;
    const allTools = getAllManifestTools(loaded);
    if (allTools.length === 0) return;
    const cachedIds = await getCachedToolIds(allTools, {
      cacheStorage: options.cacheStorage,
    });
    if (isDisposed()) return;
    let changed = false;
    const nextStates: Record<string, ToolOfflineProgress> = { ...toolStates.value };
    for (const tool of allTools) {
      const current = toolStates.value[tool.toolId];
      if (current?.state === 'running') continue;
      if (cachedIds.has(tool.toolId)) {
        const total = tool.assets.length + 1;
        if (current?.state !== 'ready' || current.done !== total || current.total !== total) {
          nextStates[tool.toolId] = { state: 'ready', done: total, total };
          changed = true;
        }
      } else if (current?.state === 'ready') {
        nextStates[tool.toolId] = IDLE_PROGRESS;
        changed = true;
      }
    }
    if (changed) {
      toolStates.value = nextStates;
    }
    const allStandardCached =
      loaded.standard.tools.length > 0 &&
      loaded.standard.tools.every((entry) => toolStates.value[entry.toolId]?.state === 'ready');
    if (standardState.value === 'idle' && allStandardCached) {
      standardState.value = 'ready';
    } else if (standardState.value === 'ready' && !allStandardCached) {
      standardState.value = 'idle';
    }
  }

  async function inspectCachedTools(loaded: OfflineAssetsManifest): Promise<void> {
    if (isDisposed()) return;
    if (inspectInFlight) {
      inspectPending = true;
      await inspectInFlight;
      return;
    }
    const run = (async () => {
      try {
        await runInspectCachedTools(loaded);
        while (inspectPending && !isDisposed()) {
          inspectPending = false;
          const currentManifest = manifest.value ?? loaded;
          await runInspectCachedTools(currentManifest);
        }
      } finally {
        inspectInFlight = null;
      }
    })();
    inspectInFlight = run;
    await run;
  }

  async function ensureLoaded(): Promise<OfflineAssetsManifest | null> {
    if (manifest.value) return manifest.value;
    if (loadPromise) return loadPromise;

    manifestState.value = 'loading';
    loadPromise = (async () => {
      try {
        const loaded = await fetchOfflineAssetsManifest({
          cacheStorage: options.cacheStorage,
          fetchImpl: options.fetchImpl,
          isOffline: isOfflinePort,
        });
        manifest.value = loaded;
        manifestState.value = 'ready';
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
      setToolState(toolId, { state: 'error', done: 0, total: 0 });
      return;
    }
    const tool = findManifestToolById(loaded, toolId);
    if (!tool) return;

    toolAbortCtrls.get(toolId)?.abort();
    const ctrl = new AbortController();
    toolAbortCtrls.set(toolId, ctrl);
    const totalCount = tool.assets.length + 1;
    setToolState(toolId, { state: 'running', done: 0, total: totalCount });

    activeStoreDownloads += 1;
    try {
      await warmUpTool(tool, {
        signal: ctrl.signal,
        cacheStorage: options.cacheStorage,
        fetchImpl: options.fetchImpl,
        onProgress: ({ completed, total }) => {
          setToolState(toolId, { state: 'running', done: completed, total });
        },
      });
      setToolState(toolId, { state: 'ready', done: totalCount, total: totalCount });
      if (
        loaded.standard.tools.length > 0 &&
        loaded.standard.tools.every((entry) => toolStates.value[entry.toolId]?.state === 'ready')
      ) {
        standardState.value = 'ready';
      }
    } catch (error: unknown) {
      if (isAbortError(error)) {
        setToolState(toolId, { state: 'cancelled', done: 0, total: 0 });
      } else {
        setToolState(toolId, { state: 'error', done: 0, total: 0 });
      }
    } finally {
      activeStoreDownloads -= 1;
      if (toolAbortCtrls.get(toolId) === ctrl) {
        toolAbortCtrls.delete(toolId);
      }
    }
  }

  function cancelTool(toolId: string): void {
    toolAbortCtrls.get(toolId)?.abort();
  }

  async function downloadAllStandard(): Promise<void> {
    standardAbortCtrl?.abort();
    const ctrl = new AbortController();
    standardAbortCtrl = ctrl;
    standardState.value = 'running';
    standardDone.value = 0;
    standardTotal.value = 0;

    activeStoreDownloads += 1;
    try {
      const loaded =
        manifest.value ??
        (await fetchOfflineAssetsManifest({
          signal: ctrl.signal,
          cacheStorage: options.cacheStorage,
          fetchImpl: options.fetchImpl,
          isOffline: isOfflinePort,
        }));
      manifest.value = loaded;
      manifestState.value = 'ready';
      const inspectPromise = inspectCachedTools(loaded);
      await warmUpStandardTools({
        manifest: loaded,
        signal: ctrl.signal,
        cacheStorage: options.cacheStorage,
        fetchImpl: options.fetchImpl,
        onProgress: ({ completed, total }) => {
          standardDone.value = completed;
          standardTotal.value = total;
        },
      });
      await inspectPromise;
      const updates: Record<string, ToolOfflineProgress> = { ...toolStates.value };
      for (const tool of loaded.standard.tools) {
        const total = tool.assets.length + 1;
        updates[tool.toolId] = { state: 'ready', done: total, total };
      }
      toolStates.value = updates;
      standardState.value = 'ready';
    } catch (error: unknown) {
      if (isAbortError(error)) {
        standardState.value = 'cancelled';
      } else {
        standardState.value = 'error';
      }
    } finally {
      activeStoreDownloads -= 1;
      if (standardAbortCtrl === ctrl) {
        standardAbortCtrl = null;
      }
    }
  }

  function cancelAllStandard(): void {
    standardAbortCtrl?.abort();
  }

  async function downloadAllHeavy(): Promise<void> {
    const loaded = manifest.value ?? (await ensureLoaded());
    const targets = loaded?.heavy ?? [];
    if (targets.length === 0) return;

    bulkHeavyAbortCtrl?.abort();
    const ctrl = new AbortController();
    bulkHeavyAbortCtrl = ctrl;
    bulkHeavyState.value = 'running';
    bulkHeavyDone.value = 0;
    bulkHeavyTotal.value = 0;

    activeStoreDownloads += 1;
    try {
      await warmUpAllHeavyTools(targets, {
        signal: ctrl.signal,
        cacheStorage: options.cacheStorage,
        fetchImpl: options.fetchImpl,
        onProgress: ({ completed, total }) => {
          bulkHeavyDone.value = completed;
          bulkHeavyTotal.value = total;
        },
      });
      const updates: Record<string, ToolOfflineProgress> = { ...toolStates.value };
      for (const tool of targets) {
        const total = tool.assets.length + 1;
        updates[tool.toolId] = { state: 'ready', done: total, total };
      }
      toolStates.value = updates;
      bulkHeavyState.value = 'ready';
    } catch (error: unknown) {
      if (isAbortError(error)) {
        bulkHeavyState.value = 'cancelled';
      } else {
        bulkHeavyState.value = 'error';
      }
    } finally {
      activeStoreDownloads -= 1;
      if (bulkHeavyAbortCtrl === ctrl) {
        bulkHeavyAbortCtrl = null;
      }
    }
  }

  function cancelAllHeavy(): void {
    bulkHeavyAbortCtrl?.abort();
  }

  function cancelAll(): void {
    standardAbortCtrl?.abort();
    bulkHeavyAbortCtrl?.abort();
    for (const ctrl of toolAbortCtrls.values()) {
      ctrl.abort();
    }
    toolAbortCtrls.clear();
  }

  const shouldAttachListeners = typeof window !== 'undefined' && options.attachListeners !== false;
  let unsubscribeCacheChanges: (() => void) | null = null;

  const onOnline = (): void => {
    isOnline.value = true;
    if (!manifest.value) {
      void ensureLoaded();
    }
  };
  const onOffline = (): void => {
    isOnline.value = false;
  };
  const onPageHide = (): void => {
    disposed = true;
    cancelAll();
  };

  if (shouldAttachListeners) {
    unsubscribeCacheChanges = subscribeAssetCacheChanges(() => {
      if (activeStoreDownloads > 0 || !manifest.value) return;
      void inspectCachedTools(manifest.value);
    });
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('pagehide', onPageHide);
  }

  return {
    store: {
      manifest,
      manifestState,
      isOnline,
      standardState,
      standardDone,
      standardTotal,
      bulkHeavyState,
      bulkHeavyDone,
      bulkHeavyTotal,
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
      cancelTool,
      downloadAllStandard,
      cancelAllStandard,
      downloadAllHeavy,
      cancelAllHeavy,
      cancelAll,
    },
    cleanup() {
      disposed = true;
      cancelAll();
      unsubscribeCacheChanges?.();
      unsubscribeCacheChanges = null;
      if (shouldAttachListeners) {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
        window.removeEventListener('pagehide', onPageHide);
      }
    },
  };
}

const storesByApp = new WeakMap<App, OfflineStore>();

/**
 * Returns the app-scoped reactive offline download store (SSR-safe & test-isolated via WeakMap).
 */
export function useOfflineStore(): OfflineStore {
  const app = getCurrentInstance()?.appContext.app;
  if (!app) {
    return createOfflineStore({ attachListeners: false }).store;
  }
  let store = storesByApp.get(app);
  if (!store) {
    const created = createOfflineStore();
    store = created.store;
    storesByApp.set(app, store);
    app.onUnmount(created.cleanup);
  }
  return store;
}
