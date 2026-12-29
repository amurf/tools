import {
  HEAVY_ASSET_CACHE_NAME,
  HeavyAssetLoadError,
  cacheValidatedAsset,
  isHeavyAssetSetCached,
} from '@suite/core';

export const TOOL_PAGES_CACHE_NAME = 'suite-tool-pages';
export const OFFLINE_MANIFEST_URL = '/offline-assets.json';

export interface OfflineAssetEntry {
  readonly url: string;
  readonly bytes: number;
}

export interface ToolOfflineEntry {
  readonly toolId: string;
  readonly name: string;
  readonly route: string;
  readonly assets: readonly OfflineAssetEntry[];
  readonly binaryBytes: number;
  readonly totalBytes: number;
}

export type HeavyToolOfflineEntry = ToolOfflineEntry;

export interface StandardOfflineTier {
  readonly routes: readonly string[];
  readonly assets: readonly OfflineAssetEntry[];
  readonly totalBytes: number;
  readonly tools: readonly ToolOfflineEntry[];
}

export interface OfflineAssetsManifest {
  readonly version: 2;
  readonly heavyThresholdBytes: number;
  readonly standard: StandardOfflineTier;
  readonly heavy: readonly HeavyToolOfflineEntry[];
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

export type HeavyWarmupResult = ToolWarmupResult;

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function parseAssetEntries(raw: unknown): readonly OfflineAssetEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error('Malformed offline asset manifest: assets must be an array.');
  }
  const entries: OfflineAssetEntry[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) {
      throw new Error('Malformed offline asset manifest entry.');
    }
    const url: unknown = Reflect.get(item, 'url');
    const bytes: unknown = Reflect.get(item, 'bytes');
    if (typeof url !== 'string' || !isNonNegativeNumber(bytes)) {
      throw new Error('Malformed offline asset manifest entry.');
    }
    entries.push({ url, bytes });
  }
  return entries;
}

function resolveAssetIndexes(
  raw: unknown,
  pool: readonly OfflineAssetEntry[],
  label: string,
): readonly OfflineAssetEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error(`Malformed offline asset manifest: ${label} must be an array.`);
  }
  const entries: OfflineAssetEntry[] = [];
  for (const idx of raw) {
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= pool.length) {
      throw new Error(`Malformed offline asset manifest: invalid asset index in ${label}.`);
    }
    const resolved = pool[idx];
    if (!resolved) {
      throw new Error(`Malformed offline asset manifest: missing asset index in ${label}.`);
    }
    entries.push(resolved);
  }
  return entries;
}

function parseToolEntries(
  raw: unknown,
  label: string,
  pool: readonly OfflineAssetEntry[] | null,
): readonly ToolOfflineEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error(`Malformed offline asset manifest: ${label} must be an array.`);
  }
  const entries: ToolOfflineEntry[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) {
      throw new Error(`Malformed ${label} offline tool entry.`);
    }
    const toolId: unknown = Reflect.get(item, 'toolId');
    const name: unknown = Reflect.get(item, 'name');
    const route: unknown = Reflect.get(item, 'route');
    const binaryBytes: unknown = Reflect.get(item, 'binaryBytes');
    const totalBytes: unknown = Reflect.get(item, 'totalBytes');
    if (
      typeof toolId !== 'string' ||
      typeof name !== 'string' ||
      typeof route !== 'string' ||
      !isNonNegativeNumber(binaryBytes) ||
      !isNonNegativeNumber(totalBytes)
    ) {
      throw new Error(`Malformed ${label} offline tool entry.`);
    }
    const assets = pool
      ? resolveAssetIndexes(Reflect.get(item, 'assetIndexes'), pool, `${label}[${toolId}]`)
      : parseAssetEntries(Reflect.get(item, 'assets'));
    entries.push({
      toolId,
      name,
      route,
      assets,
      binaryBytes,
      totalBytes,
    });
  }
  return entries;
}

export function parseOfflineAssetsManifest(raw: unknown): OfflineAssetsManifest {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Invalid offline asset manifest.');
  }
  const version: unknown = Reflect.get(raw, 'version');
  const heavyThresholdBytes: unknown = Reflect.get(raw, 'heavyThresholdBytes');
  const standardRaw: unknown = Reflect.get(raw, 'standard');
  const heavyRaw: unknown = Reflect.get(raw, 'heavy');

  if ((version !== 2 && version !== 3) || !isNonNegativeNumber(heavyThresholdBytes)) {
    throw new Error('Malformed offline asset manifest version.');
  }
  if (typeof standardRaw !== 'object' || standardRaw === null) {
    throw new Error('Malformed offline asset manifest: missing standard tier.');
  }

  const routes: unknown = Reflect.get(standardRaw, 'routes');
  const totalBytes: unknown = Reflect.get(standardRaw, 'totalBytes');
  const toolsRaw: unknown = Reflect.get(standardRaw, 'tools');
  if (!isStringArray(routes) || !isNonNegativeNumber(totalBytes)) {
    throw new Error('Malformed offline asset manifest standard tier.');
  }

  const pool = version === 3 ? parseAssetEntries(Reflect.get(raw, 'assets')) : null;
  const standardAssets = pool
    ? resolveAssetIndexes(Reflect.get(standardRaw, 'assetIndexes'), pool, 'standard.assetIndexes')
    : parseAssetEntries(Reflect.get(standardRaw, 'assets'));

  return {
    version: 2,
    heavyThresholdBytes,
    standard: {
      routes,
      assets: standardAssets,
      totalBytes,
      tools: toolsRaw === undefined ? [] : parseToolEntries(toolsRaw, 'standard.tools', pool),
    },
    heavy: parseToolEntries(heavyRaw, 'heavy', pool),
  };
}

function defaultIsOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

function resolveOptionalCaches(override?: CacheStorage): CacheStorage | null {
  if (override) return override;
  return typeof caches !== 'undefined' ? caches : null;
}

async function readCachedManifest(
  cacheStorage: CacheStorage | null,
): Promise<OfflineAssetsManifest | null> {
  if (!cacheStorage) return null;
  try {
    const pagesCache = await cacheStorage.open(TOOL_PAGES_CACHE_NAME);
    const cached = await pagesCache.match(OFFLINE_MANIFEST_URL);
    if (!cached || !cached.ok) return null;
    return parseOfflineAssetsManifest(await cached.json());
  } catch {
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
    await pagesCache.put(
      OFFLINE_MANIFEST_URL,
      new Response(JSON.stringify(manifest), {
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
    if (!manifestResp.ok) {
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

function toPathname(rawUrl: string): string {
  if (rawUrl.startsWith('/')) {
    return rawUrl.split(/[?#]/, 1)[0] ?? rawUrl;
  }
  try {
    return new URL(rawUrl).pathname;
  } catch {
    return rawUrl;
  }
}

/**
 * Fast batch cache check for all manifest tools using two `cache.keys()` calls
 * instead of hundreds of individual `cache.match()` IPC round-trips.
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
    const [pageKeys, assetKeys] = await Promise.all([pagesCache.keys(), assetsCache.keys()]);
    const cachedPages = new Set(pageKeys.map((req) => toPathname(req.url)));
    const cachedAssets = new Set(assetKeys.map((req) => toPathname(req.url)));

    for (const tool of tools) {
      if (!cachedPages.has(tool.route)) continue;
      if (tool.assets.every((asset) => cachedAssets.has(asset.url))) {
        cachedIds.add(tool.toolId);
      }
    }
  } catch {
    // Ignore Cache Storage errors in restricted contexts or during page teardown.
  }

  return cachedIds;
}

/**
 * Checks whether a Tool's HTML route and all of its lazy assets are present in Cache Storage.
 */
export async function isToolCachedOffline(
  tool: ToolOfflineEntry,
  options: {
    readonly cacheStorage?: CacheStorage;
    readonly requireRoute?: boolean;
  } = {},
): Promise<boolean> {
  const cacheStorage = resolveOptionalCaches(options.cacheStorage);
  if (!cacheStorage) return false;

  try {
    if (options.requireRoute !== false) {
      const pagesCache = await cacheStorage.open(TOOL_PAGES_CACHE_NAME);
      const pageHit = await pagesCache.match(tool.route);
      if (!pageHit || !pageHit.ok) return false;
    }
    return await isHeavyAssetSetCached(tool.assets, { cacheStorage });
  } catch {
    return false;
  }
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
      if (!response.ok) {
        throw new Error(`Failed to download ${entry.url}`);
      }
      await entry.cache.put(entry.url, response.clone());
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

function resolveCaches(override?: CacheStorage): CacheStorage {
  if (override) return override;
  if (typeof caches === 'undefined') {
    throw new Error('Cache Storage is not available in this browser context.');
  }
  return caches;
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
 * Fetches and populates Cache Storage for a single explicitly opted-in Heavy Asset Tool.
 */
export async function warmUpHeavyTool(
  tool: HeavyToolOfflineEntry,
  options: WarmupOptions = {},
): Promise<HeavyWarmupResult> {
  return warmUpTool(tool, options);
}

/**
 * Fetches and populates Cache Storage for all explicitly opted-in Heavy Asset Tools.
 */
export async function warmUpAllHeavyTools(
  tools: readonly HeavyToolOfflineEntry[],
  options: WarmupOptions = {},
): Promise<HeavyWarmupResult> {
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

/**
 * Backwards-compatible alias for Standard Tools warm-up (`<= 2 MB` raw/Tool).
 */
export async function warmUpAllToolsForOffline(
  options: StandardWarmupOptions = {},
): Promise<{ readonly cachedCount: number }> {
  const result = await warmUpStandardTools(options);
  return { cachedCount: result.cachedCount };
}
