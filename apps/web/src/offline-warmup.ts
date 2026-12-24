import { isHtmlContentType } from '@suite/core';

export interface OfflineAssetEntry {
  readonly url: string;
  readonly bytes: number;
}

export interface StandardOfflineTier {
  readonly routes: readonly string[];
  readonly assets: readonly OfflineAssetEntry[];
  readonly totalBytes: number;
}

export interface HeavyToolOfflineEntry {
  readonly toolId: string;
  readonly name: string;
  readonly route: string;
  readonly assets: readonly OfflineAssetEntry[];
  readonly binaryBytes: number;
  readonly totalBytes: number;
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

export interface HeavyWarmupResult {
  readonly cachedCount: number;
  readonly totalBytes: number;
}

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

function parseHeavyEntries(raw: unknown): readonly HeavyToolOfflineEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error('Malformed offline asset manifest: heavy must be an array.');
  }
  const entries: HeavyToolOfflineEntry[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) {
      throw new Error('Malformed heavy offline tool entry.');
    }
    const toolId: unknown = Reflect.get(item, 'toolId');
    const name: unknown = Reflect.get(item, 'name');
    const route: unknown = Reflect.get(item, 'route');
    const assets: unknown = Reflect.get(item, 'assets');
    const binaryBytes: unknown = Reflect.get(item, 'binaryBytes');
    const totalBytes: unknown = Reflect.get(item, 'totalBytes');
    if (
      typeof toolId !== 'string' ||
      typeof name !== 'string' ||
      typeof route !== 'string' ||
      !isNonNegativeNumber(binaryBytes) ||
      !isNonNegativeNumber(totalBytes)
    ) {
      throw new Error('Malformed heavy offline tool entry.');
    }
    entries.push({
      toolId,
      name,
      route,
      assets: parseAssetEntries(assets),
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

  if (version !== 2 || !isNonNegativeNumber(heavyThresholdBytes)) {
    throw new Error('Malformed offline asset manifest version.');
  }
  if (typeof standardRaw !== 'object' || standardRaw === null) {
    throw new Error('Malformed offline asset manifest: missing standard tier.');
  }

  const routes: unknown = Reflect.get(standardRaw, 'routes');
  const assets: unknown = Reflect.get(standardRaw, 'assets');
  const totalBytes: unknown = Reflect.get(standardRaw, 'totalBytes');
  if (!isStringArray(routes) || !isNonNegativeNumber(totalBytes)) {
    throw new Error('Malformed offline asset manifest standard tier.');
  }

  return {
    version: 2,
    heavyThresholdBytes,
    standard: {
      routes,
      assets: parseAssetEntries(assets),
      totalBytes,
    },
    heavy: parseHeavyEntries(heavyRaw),
  };
}

export async function fetchOfflineAssetsManifest(
  options: {
    readonly signal?: AbortSignal;
    readonly fetchImpl?: typeof fetch;
  } = {},
): Promise<OfflineAssetsManifest> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const manifestResp = await fetchImpl('/offline-assets.json', {
    cache: 'no-cache',
    signal: options.signal,
  });
  if (!manifestResp.ok) {
    throw new Error('Could not load offline asset list.');
  }
  return parseOfflineAssetsManifest(await manifestResp.json());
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
      const existing = await entry.cache.match(entry.url);
      if (!existing || isHtmlContentType(existing.headers)) {
        const response = await fetchImpl(entry.url, { signal: options.signal });
        if (!response.ok) {
          throw new Error(`Failed to download ${entry.url}`);
        }
        if (isHtmlContentType(response.headers)) {
          throw new Error(`Unexpected HTML response while caching asset ${entry.url}`);
        }
        await entry.cache.put(entry.url, response.clone());
      }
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
    }));

  const [pagesCache, assetsCache] = await Promise.all([
    cacheStorage.open('suite-tool-pages'),
    cacheStorage.open('suite-lazy-assets'),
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
 * Fetches and populates Cache Storage for a single explicitly opted-in Heavy Asset Tool.
 */
export async function warmUpHeavyTool(
  tool: HeavyToolOfflineEntry,
  options: WarmupOptions = {},
): Promise<HeavyWarmupResult> {
  const cacheStorage = resolveCaches(options.cacheStorage);
  const [pagesCache, assetsCache] = await Promise.all([
    cacheStorage.open('suite-tool-pages'),
    cacheStorage.open('suite-lazy-assets'),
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
): Promise<HeavyWarmupResult> {
  const cacheStorage = resolveCaches(options.cacheStorage);
  const [pagesCache, assetsCache] = await Promise.all([
    cacheStorage.open('suite-tool-pages'),
    cacheStorage.open('suite-lazy-assets'),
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
