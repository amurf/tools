export const HEAVY_ASSET_THRESHOLD_BYTES = 2 * 1024 * 1024;
export const HEAVY_ASSET_MAX_SINGLE_BYTES = 15 * 1024 * 1024;
export const HEAVY_ASSET_CACHE_NAME = 'suite-lazy-assets';

export interface HeavyAssetDescriptor {
  readonly url: string;
  readonly bytes: number;
  readonly label?: string;
}

export type HeavyAssetLoadState = 'idle' | 'downloading' | 'ready' | 'offline-uncached' | 'error';

export type HeavyAssetLoadErrorCode =
  | 'OFFLINE_UNCACHED'
  | 'NETWORK_ERROR'
  | 'INVALID_ASSET_URL'
  | 'ABORTED';

export interface HeavyAssetProgress {
  readonly completedAssets: number;
  readonly totalAssets: number;
  readonly loadedBytes: number;
  readonly totalBytes: number;
  readonly ratio: number;
}

export class HeavyAssetLoadError extends Error {
  readonly code: HeavyAssetLoadErrorCode;

  constructor(code: HeavyAssetLoadErrorCode, message: string) {
    super(message);
    this.name = 'HeavyAssetLoadError';
    this.code = code;
  }
}

export interface HeavyAssetCacheCheckOptions {
  readonly cacheName?: string;
  readonly cacheStorage?: CacheStorage;
}

export interface EnsureHeavyAssetsOptions extends HeavyAssetCacheCheckOptions {
  readonly fetchImpl?: typeof fetch;
  readonly isOffline?: () => boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: HeavyAssetProgress) => void;
}

export interface EnsureHeavyAssetsResult {
  readonly downloadedBytes: number;
  readonly fromCacheCount: number;
  readonly fetchedCount: number;
}

function resolveCacheStorage(override?: CacheStorage): CacheStorage | null {
  if (override) return override;
  return typeof caches !== 'undefined' ? caches : null;
}

function defaultIsOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

function assertSameOriginAssetUrl(url: string): void {
  if (!url.startsWith('/assets/') || url.includes('..') || url.includes('//')) {
    throw new HeavyAssetLoadError(
      'INVALID_ASSET_URL',
      `Heavy asset URL must be a same-origin /assets/ path: ${url}`,
    );
  }
}

export function getHeavyAssetsTotalBytes(assets: readonly HeavyAssetDescriptor[]): number {
  let total = 0;
  for (const asset of assets) {
    total += Math.max(0, asset.bytes);
  }
  return total;
}

/**
 * Checks whether every Heavy Asset descriptor in the set is already present in
 * Service Worker Cache Storage. Never writes to IndexedDB or calls navigator.storage.persist().
 */
export async function isHeavyAssetSetCached(
  assets: readonly HeavyAssetDescriptor[],
  options: HeavyAssetCacheCheckOptions = {},
): Promise<boolean> {
  if (assets.length === 0) return true;
  const storage = resolveCacheStorage(options.cacheStorage);
  if (!storage) return false;

  const cache = await storage.open(options.cacheName ?? HEAVY_ASSET_CACHE_NAME);
  for (const asset of assets) {
    assertSameOriginAssetUrl(asset.url);
    const hit = await cache.match(asset.url);
    if (!hit) return false;
  }
  return true;
}

/**
 * Ensures all Heavy Assets for a Tool are cached in Cache Storage (`suite-lazy-assets`).
 * Validates same-origin `/assets/` URLs, reports byte-level download progress, and throws
 * `HeavyAssetLoadError('OFFLINE_UNCACHED')` when offline and an asset is missing from cache.
 */
export async function ensureHeavyAssetsCached(
  assets: readonly HeavyAssetDescriptor[],
  options: EnsureHeavyAssetsOptions = {},
): Promise<EnsureHeavyAssetsResult> {
  for (const asset of assets) {
    assertSameOriginAssetUrl(asset.url);
  }

  const totalAssets = assets.length;
  const totalBytes = getHeavyAssetsTotalBytes(assets);
  const storage = resolveCacheStorage(options.cacheStorage);
  const cache = storage ? await storage.open(options.cacheName ?? HEAVY_ASSET_CACHE_NAME) : null;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const isOffline = options.isOffline ?? defaultIsOffline;

  let completedAssets = 0;
  let loadedBytes = 0;
  let downloadedBytes = 0;
  let fromCacheCount = 0;
  let fetchedCount = 0;

  const emitProgress = (inFlightBytes = 0): void => {
    const currentBytes = Math.min(totalBytes, loadedBytes + inFlightBytes);
    const ratio =
      totalBytes > 0
        ? Math.min(1, currentBytes / totalBytes)
        : totalAssets > 0
          ? completedAssets / totalAssets
          : 1;
    options.onProgress?.({
      completedAssets,
      totalAssets,
      loadedBytes: currentBytes,
      totalBytes,
      ratio,
    });
  };

  emitProgress(0);

  for (const asset of assets) {
    if (options.signal?.aborted) {
      throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
    }

    const cached = cache ? await cache.match(asset.url) : undefined;
    if (cached) {
      fromCacheCount += 1;
      completedAssets += 1;
      loadedBytes += asset.bytes;
      emitProgress(0);
      continue;
    }

    if (isOffline()) {
      throw new HeavyAssetLoadError(
        'OFFLINE_UNCACHED',
        `Cannot download ${asset.label ?? asset.url} while offline.`,
      );
    }

    let response: Response;
    try {
      response = await fetchImpl(asset.url, { signal: options.signal });
    } catch (error: unknown) {
      if (
        options.signal?.aborted ||
        (error instanceof DOMException && error.name === 'AbortError')
      ) {
        throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
      }
      if (isOffline()) {
        throw new HeavyAssetLoadError(
          'OFFLINE_UNCACHED',
          `Cannot download ${asset.label ?? asset.url} while offline.`,
        );
      }
      throw new HeavyAssetLoadError(
        'NETWORK_ERROR',
        `Could not download ${asset.label ?? asset.url}.`,
      );
    }

    if (!response.ok) {
      throw new HeavyAssetLoadError(
        'NETWORK_ERROR',
        `Failed to download ${asset.label ?? asset.url} (HTTP ${response.status}).`,
      );
    }

    const buffer = await response.arrayBuffer();
    if (options.signal?.aborted) {
      throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
    }

    if (cache) {
      const cacheResponse = new Response(buffer, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
      await cache.put(asset.url, cacheResponse);
    }

    const actualBytes = buffer.byteLength > 0 ? buffer.byteLength : asset.bytes;
    downloadedBytes += actualBytes;
    fetchedCount += 1;
    completedAssets += 1;
    loadedBytes += asset.bytes;
    emitProgress(0);
  }

  return { downloadedBytes, fromCacheCount, fetchedCount };
}
