export const HEAVY_ASSET_THRESHOLD_BYTES = 2 * 1024 * 1024;
export const HEAVY_ASSET_MAX_SINGLE_BYTES = 15 * 1024 * 1024;
export const HEAVY_ASSET_CACHE_NAME = 'tools-lazy-assets';
export const TOOL_PAGES_CACHE_NAME = 'tools-pages';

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

  constructor(code: HeavyAssetLoadErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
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
  readonly forceRefresh?: boolean;
  readonly onProgress?: (progress: HeavyAssetProgress) => void;
}

export interface EnsureHeavyAssetsResult {
  readonly downloadedBytes: number;
  readonly fromCacheCount: number;
  readonly fetchedCount: number;
}

export interface LoadCachedAssetBytesOptions extends HeavyAssetCacheCheckOptions {
  readonly label?: string;
  readonly fetchImpl?: typeof fetch;
  readonly isOffline?: () => boolean;
  readonly signal?: AbortSignal;
}

export interface CacheValidatedAssetOptions {
  readonly label?: string;
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly forceRefresh?: boolean;
  readonly isOffline?: () => boolean;
  readonly onChunk?: (receivedBytes: number) => void;
}

export interface CacheValidatedAssetResult {
  readonly fetched: boolean;
  readonly byteLength: number;
}

function isHtmlContentType(headers: Headers): boolean {
  const contentType = headers.get('content-type');
  return (
    typeof contentType === 'string' && contentType.trim().toLowerCase().startsWith('text/html')
  );
}

function isWasmAssetUrl(url: string): boolean {
  const pathname = url.split(/[?#]/, 1)[0] ?? '';
  return pathname.toLowerCase().endsWith('.wasm');
}

function hasValidWasmMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x73 &&
    bytes[3] === 0x6d
  );
}

function isValidHeavyAssetPayload(url: string, headers: Headers, bytes: Uint8Array): boolean {
  if (isHtmlContentType(headers)) return false;
  if (bytes.byteLength === 0) return false;
  if (isWasmAssetUrl(url) && !hasValidWasmMagic(bytes)) return false;
  return true;
}

/**
 * Constructs a Cache Storage–safe Response from already-decoded bytes.
 * Strips `Content-Encoding` and `Content-Length` because `fetch()` already
 * decompressed the body (e.g., Brotli/gzip on Cloudflare Pages); preserving
 * them causes `ERR_CONTENT_DECODING_FAILED` when the cached entry is later read.
 */
function createCacheableAssetResponse(bytes: Uint8Array, source: Response): Response {
  const headers = new Headers(source.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Response(copy.buffer, {
    status: source.status,
    statusText: source.statusText,
    headers,
  });
}

function resolveCacheStorage(override?: CacheStorage): CacheStorage | null {
  if (override) return override;
  return typeof caches !== 'undefined' ? caches : null;
}

async function safeOpenCache(
  storage: CacheStorage | null,
  cacheName: string,
): Promise<Cache | null> {
  if (!storage) return null;
  try {
    return await storage.open(cacheName);
  } catch {
    return null;
  }
}

async function safeCacheMatch(cache: Cache | null, url: string): Promise<Response | undefined> {
  if (!cache) return undefined;
  try {
    return await cache.match(url);
  } catch {
    return undefined;
  }
}

async function safeCachePut(cache: Cache | null, url: string, response: Response): Promise<void> {
  if (!cache) return;
  try {
    await cache.put(url, response);
  } catch {
    // Ignore SecurityError / QuotaExceededError so active sessions degrade cleanly.
  }
}

async function safeCacheDelete(cache: Cache | null, url: string): Promise<void> {
  if (!cache) return;
  try {
    const deleted = await cache.delete(url);
    if (deleted) {
      notifyAssetCacheChanged(url);
    }
  } catch {
    // Ignore Cache Storage errors in restricted contexts (e.g., Firefox Private Browsing).
  }
}

async function readResponseBytes(
  response: Response,
  options: {
    readonly signal?: AbortSignal;
    readonly onChunk?: (receivedBytes: number) => void;
  },
): Promise<Uint8Array> {
  const body = response.body;
  if (!body || typeof body.getReader !== 'function') {
    const buffer = await response.arrayBuffer();
    if (options.signal?.aborted) {
      throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
    }
    const bytes = new Uint8Array(buffer);
    options.onChunk?.(bytes.byteLength);
    return bytes;
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  try {
    let reading = true;
    while (reading) {
      if (options.signal?.aborted) {
        await reader.cancel().catch(() => {});
        throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
      }
      const { done, value } = await reader.read();
      if (done) {
        reading = false;
      } else if (value.byteLength > 0) {
        chunks.push(value);
        received += value.byteLength;
        options.onChunk?.(received);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function defaultIsOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

function assertSameOriginAssetUrl(url: string, requireAssetsPrefix = true): void {
  const validPrefix = requireAssetsPrefix ? url.startsWith('/assets/') : url.startsWith('/');
  if (!validPrefix || url.startsWith('//') || url.includes('..') || url.includes('//')) {
    throw new HeavyAssetLoadError(
      'INVALID_ASSET_URL',
      `INVALID_ASSET_URL: Heavy asset URL must be a same-origin ${requireAssetsPrefix ? '/assets/' : '/'} path: ${url}`,
    );
  }
}

interface FetchValidatedAssetPayloadOptions {
  readonly label: string;
  readonly fetchImpl: typeof fetch;
  readonly isOffline: () => boolean;
  readonly signal?: AbortSignal;
  readonly credentials?: RequestCredentials;
  readonly onChunk?: (receivedBytes: number) => void;
}

async function fetchValidatedAssetPayload(
  url: string,
  options: FetchValidatedAssetPayloadOptions,
): Promise<{ readonly bytes: Uint8Array; readonly response: Response }> {
  const { label, fetchImpl, isOffline, signal, credentials, onChunk } = options;

  if (signal?.aborted) {
    throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
  }

  if (isOffline()) {
    throw new HeavyAssetLoadError('OFFLINE_UNCACHED', `Cannot download ${label} while offline.`);
  }

  let response: Response;
  try {
    response = await fetchImpl(url, {
      ...(credentials ? { credentials } : {}),
      signal,
    });
  } catch (error: unknown) {
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
    }
    if (isOffline()) {
      throw new HeavyAssetLoadError('OFFLINE_UNCACHED', `Cannot download ${label} while offline.`);
    }
    throw new HeavyAssetLoadError('NETWORK_ERROR', `Could not download ${label}.`, {
      cause: error,
    });
  }

  if (!response.ok) {
    throw new HeavyAssetLoadError(
      'NETWORK_ERROR',
      `Failed to download ${label} (HTTP ${response.status}).`,
    );
  }

  if (isHtmlContentType(response.headers)) {
    throw new HeavyAssetLoadError(
      'NETWORK_ERROR',
      `Unexpected HTML response while downloading ${label}.`,
    );
  }

  let bytes: Uint8Array;
  try {
    bytes = onChunk
      ? await readResponseBytes(response, { signal, onChunk })
      : new Uint8Array(await response.arrayBuffer());
  } catch (error: unknown) {
    if (error instanceof HeavyAssetLoadError) {
      throw error;
    }
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
    }
    if (isOffline()) {
      throw new HeavyAssetLoadError('OFFLINE_UNCACHED', `Cannot download ${label} while offline.`);
    }
    throw new HeavyAssetLoadError('NETWORK_ERROR', `Could not read ${label}.`, { cause: error });
  }

  if (signal?.aborted) {
    throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
  }

  if (!isValidHeavyAssetPayload(url, response.headers, bytes)) {
    throw new HeavyAssetLoadError(
      'NETWORK_ERROR',
      `Downloaded ${label} payload was empty or corrupted.`,
    );
  }

  return { bytes, response };
}

async function readValidCachedEntry(cache: Cache | null, url: string): Promise<Uint8Array | null> {
  const cached = await safeCacheMatch(cache, url);
  if (!cached) return null;
  if (!cached.ok || isHtmlContentType(cached.headers)) {
    await safeCacheDelete(cache, url);
    return null;
  }
  try {
    const bytes = new Uint8Array(await cached.arrayBuffer());
    if (isValidHeavyAssetPayload(url, cached.headers, bytes)) {
      return bytes;
    }
    await safeCacheDelete(cache, url);
    return null;
  } catch {
    await safeCacheDelete(cache, url);
    return null;
  }
}

type AssetCacheListener = (url?: string) => void;
const assetCacheListeners = new Set<AssetCacheListener>();

/**
 * Subscribes to same-tab `tools-lazy-assets` cache writes and evictions so `OfflineStore`
 * and `useHeavyAssets` stay synchronized without global browser events or cross-tab side effects.
 */
export function subscribeAssetCacheChanges(listener: AssetCacheListener): () => void {
  assetCacheListeners.add(listener);
  return () => {
    assetCacheListeners.delete(listener);
  };
}

/**
 * Notifies same-tab subscribers that a cached asset (or the cache as a whole when `url` is
 * omitted) was written or evicted.
 */
export function notifyAssetCacheChanged(url?: string): void {
  for (const listener of assetCacheListeners) {
    try {
      listener(url);
    } catch {
      // Isolate subscriber errors from cache writes.
    }
  }
}

/**
 * Single canonical validity check for a cached non-HTML asset `Response` in `tools-lazy-assets`.
 */
export function isValidCachedAssetResponse(response: Response | undefined): boolean {
  return Boolean(response && response.ok && !isHtmlContentType(response.headers));
}

export function getHeavyAssetsTotalBytes(assets: readonly HeavyAssetDescriptor[]): number {
  let total = 0;
  for (const asset of assets) {
    total += Math.max(0, asset.bytes);
  }
  return total;
}

/**
 * Checks whether every Heavy Asset descriptor in the set is already present and valid in
 * Service Worker Cache Storage. Never writes to IndexedDB or calls navigator.storage.persist().
 */
export async function isHeavyAssetSetCached(
  assets: readonly HeavyAssetDescriptor[],
  options: HeavyAssetCacheCheckOptions = {},
): Promise<boolean> {
  if (assets.length === 0) return true;
  for (const asset of assets) {
    assertSameOriginAssetUrl(asset.url);
  }
  const storage = resolveCacheStorage(options.cacheStorage);
  const cache = await safeOpenCache(storage, options.cacheName ?? HEAVY_ASSET_CACHE_NAME);
  if (!cache) return false;

  for (const asset of assets) {
    const hit = await safeCacheMatch(cache, asset.url);
    if (!isValidCachedAssetResponse(hit)) return false;
  }
  return true;
}

/**
 * Validates and populates a single same-origin asset into Cache Storage (`tools-lazy-assets`).
 * Evicts poisoned HTML or corrupt `.wasm` entries, rejects SPA HTML fallbacks, verifies `.wasm`
 * magic bytes, and strips `Content-Encoding` / `Content-Length` before `cache.put()`.
 */
export async function cacheValidatedAsset(
  cache: Cache | null,
  url: string,
  options: CacheValidatedAssetOptions = {},
): Promise<CacheValidatedAssetResult> {
  const label = options.label ?? url;
  assertSameOriginAssetUrl(url);

  if (options.signal?.aborted) {
    throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
  }

  if (options.forceRefresh) {
    await safeCacheDelete(cache, url);
  } else {
    const existing = await readValidCachedEntry(cache, url);
    if (existing) {
      return { fetched: false, byteLength: existing.byteLength };
    }
  }

  const { bytes, response } = await fetchValidatedAssetPayload(url, {
    label,
    fetchImpl: options.fetchImpl ?? globalThis.fetch,
    isOffline: options.isOffline ?? defaultIsOffline,
    signal: options.signal,
    onChunk: options.onChunk,
  });

  if (cache) {
    await safeCachePut(cache, url, createCacheableAssetResponse(bytes, response));
    notifyAssetCacheChanged(url);
  }

  return { fetched: true, byteLength: bytes.byteLength };
}

/**
 * Worker-safe read-through + write-through Cache Storage loader for same-origin binary/WASM assets.
 * Enforces same-origin paths, evicts poisoned cache entries, validates HTML and `.wasm` magic bytes,
 * and backfills Cache Storage with stripped `Content-Encoding` headers for `/assets/*` paths.
 */
export async function loadCachedAssetBytes(
  url: string,
  options: LoadCachedAssetBytesOptions = {},
): Promise<Uint8Array> {
  const label = options.label ?? url;
  assertSameOriginAssetUrl(url, false);

  const storage = resolveCacheStorage(options.cacheStorage);
  const cache = await safeOpenCache(storage, options.cacheName ?? HEAVY_ASSET_CACHE_NAME);

  const cached = await readValidCachedEntry(cache, url);
  if (cached) {
    return cached;
  }

  const { bytes, response } = await fetchValidatedAssetPayload(url, {
    label,
    fetchImpl: options.fetchImpl ?? globalThis.fetch,
    isOffline: options.isOffline ?? defaultIsOffline,
    signal: options.signal,
    credentials: 'same-origin',
  });

  if (cache && url.startsWith('/assets/')) {
    await safeCachePut(cache, url, createCacheableAssetResponse(bytes, response));
    notifyAssetCacheChanged(url);
  }

  return bytes;
}

/**
 * Ensures all Heavy Assets for a Tool are cached in Cache Storage (`tools-lazy-assets`).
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
  const cache = await safeOpenCache(storage, options.cacheName ?? HEAVY_ASSET_CACHE_NAME);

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
    const result = await cacheValidatedAsset(cache, asset.url, {
      label: asset.label,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      forceRefresh: options.forceRefresh,
      isOffline: options.isOffline,
      onChunk: (received) => emitProgress(Math.min(asset.bytes, received)),
    });

    if (result.fetched) {
      downloadedBytes += result.byteLength > 0 ? result.byteLength : asset.bytes;
      fetchedCount += 1;
    } else {
      fromCacheCount += 1;
    }
    completedAssets += 1;
    loadedBytes += asset.bytes;
    emitProgress(0);
  }

  return { downloadedBytes, fromCacheCount, fetchedCount };
}
