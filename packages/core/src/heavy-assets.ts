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
  readonly forceRefresh?: boolean;
  readonly onProgress?: (progress: HeavyAssetProgress) => void;
}

export interface EnsureHeavyAssetsResult {
  readonly downloadedBytes: number;
  readonly fromCacheCount: number;
  readonly fetchedCount: number;
}

export function isHtmlContentType(headers: Headers): boolean {
  const contentType = headers.get('content-type');
  return (
    typeof contentType === 'string' && contentType.trim().toLowerCase().startsWith('text/html')
  );
}

export function isWasmAssetUrl(url: string): boolean {
  const pathname = url.split(/[?#]/, 1)[0] ?? '';
  return pathname.toLowerCase().endsWith('.wasm');
}

export function hasValidWasmMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x73 &&
    bytes[3] === 0x6d
  );
}

export function isValidHeavyAssetPayload(
  url: string,
  headers: Headers,
  bytes: Uint8Array,
): boolean {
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
export function createCacheableAssetResponse(bytes: Uint8Array, source: Response): Response {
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
    await cache.delete(url);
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
  for (const asset of assets) {
    assertSameOriginAssetUrl(asset.url);
  }
  const storage = resolveCacheStorage(options.cacheStorage);
  const cache = await safeOpenCache(storage, options.cacheName ?? HEAVY_ASSET_CACHE_NAME);
  if (!cache) return false;

  for (const asset of assets) {
    const hit = await safeCacheMatch(cache, asset.url);
    if (!hit || isHtmlContentType(hit.headers)) return false;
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
  const cache = await safeOpenCache(storage, options.cacheName ?? HEAVY_ASSET_CACHE_NAME);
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

    if (options.forceRefresh) {
      await safeCacheDelete(cache, asset.url);
    } else {
      const cached = await safeCacheMatch(cache, asset.url);
      if (cached) {
        if (isHtmlContentType(cached.headers)) {
          await safeCacheDelete(cache, asset.url);
        } else {
          fromCacheCount += 1;
          completedAssets += 1;
          loadedBytes += asset.bytes;
          emitProgress(0);
          continue;
        }
      }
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

    if (isHtmlContentType(response.headers)) {
      throw new HeavyAssetLoadError(
        'NETWORK_ERROR',
        `Unexpected HTML response while downloading ${asset.label ?? asset.url}.`,
      );
    }

    let bytes: Uint8Array;
    try {
      bytes = await readResponseBytes(response, {
        signal: options.signal,
        onChunk: (received) => emitProgress(Math.min(asset.bytes, received)),
      });
    } catch (error: unknown) {
      if (error instanceof HeavyAssetLoadError) {
        throw error;
      }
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
      throw new HeavyAssetLoadError('NETWORK_ERROR', `Could not read ${asset.label ?? asset.url}.`);
    }

    if (options.signal?.aborted) {
      throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
    }

    if (!isValidHeavyAssetPayload(asset.url, response.headers, bytes)) {
      throw new HeavyAssetLoadError(
        'NETWORK_ERROR',
        `Downloaded ${asset.label ?? asset.url} payload was empty or corrupted.`,
      );
    }

    if (cache) {
      await safeCachePut(cache, asset.url, createCacheableAssetResponse(bytes, response));
    }

    const actualBytes = bytes.byteLength > 0 ? bytes.byteLength : asset.bytes;
    downloadedBytes += actualBytes;
    fetchedCount += 1;
    completedAssets += 1;
    loadedBytes += asset.bytes;
    emitProgress(0);
  }

  return { downloadedBytes, fromCacheCount, fetchedCount };
}
