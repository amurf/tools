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

export interface CacheValidatedAssetOptions extends HeavyAssetCacheCheckOptions {
  readonly label?: string;
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly forceRefresh?: boolean;
  readonly isOffline?: () => boolean;
  readonly onChunk?: (receivedBytes: number) => void;
}

export interface CachedJsonOptions {
  readonly cacheName?: string;
  readonly cacheStorage?: CacheStorage;
}

export interface CacheValidatedAssetResult {
  readonly fetched: boolean;
  readonly byteLength: number;
}

export interface OfflineWarmupProgress {
  readonly completed: number;
  readonly total: number;
  readonly completedBytes: number;
  readonly totalBytes: number;
}

export const isHtmlContentType = (headers: Headers): boolean =>
  (headers.get('content-type') ?? '').trim().toLowerCase().startsWith('text/html');

const isWasmAssetUrl = (url: string): boolean =>
  (url.split(/[?#]/, 1)[0] ?? '').toLowerCase().endsWith('.wasm');

const hasValidWasmMagic = (b: Uint8Array): boolean =>
  b.byteLength >= 4 && b[0] === 0x00 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d;

const isValidPayload = (url: string, headers: Headers, bytes: Uint8Array): boolean =>
  !isHtmlContentType(headers) &&
  bytes.byteLength > 0 &&
  (!isWasmAssetUrl(url) || hasValidWasmMagic(bytes));

const defaultIsOffline = (): boolean => typeof navigator !== 'undefined' && !navigator.onLine;

const resolveCacheStorage = (override?: CacheStorage): CacheStorage | null =>
  override ?? (typeof caches !== 'undefined' ? caches : null);

function createCacheableAssetResponse(bytes: Uint8Array, source: Response): Response {
  const headers = new Headers(source.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  headers.set('x-tools-byte-length', String(bytes.byteLength));
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Response(copy.buffer, {
    status: source.status,
    statusText: source.statusText,
    headers,
  });
}

async function openCacheSafe(
  storage: CacheStorage | null,
  cacheName: string,
): Promise<Cache | null> {
  try {
    return storage ? await storage.open(cacheName) : null;
  } catch {
    return null;
  }
}

async function deleteCacheSafe(cache: Cache | null, url: string): Promise<void> {
  try {
    if (cache && (await cache.delete(url))) notifyAssetCacheChanged(url);
  } catch {
    // Ignore restricted storage contexts.
  }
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

function mapNetworkError(
  error: unknown,
  label: string,
  isOffline: () => boolean,
  signal?: AbortSignal,
  verb = 'download',
): HeavyAssetLoadError {
  if (error instanceof HeavyAssetLoadError) return error;
  if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
    return new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
  }
  if (isOffline()) {
    return new HeavyAssetLoadError('OFFLINE_UNCACHED', `Cannot download ${label} while offline.`);
  }
  return new HeavyAssetLoadError('NETWORK_ERROR', `Could not ${verb} ${label}.`, { cause: error });
}

async function readResponseBytes(
  response: Response,
  signal?: AbortSignal,
  onChunk?: (receivedBytes: number) => void,
): Promise<Uint8Array> {
  const body = response.body;
  if (!body || typeof body.getReader !== 'function') {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (signal?.aborted) throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
    onChunk?.(bytes.byteLength);
    return bytes;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => {});
        throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > 0) {
        chunks.push(value);
        received += value.byteLength;
        onChunk?.(received);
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

async function fetchValidatedAssetPayload(
  url: string,
  opts: {
    readonly label: string;
    readonly fetchImpl: typeof fetch;
    readonly isOffline: () => boolean;
    readonly signal?: AbortSignal;
    readonly credentials?: RequestCredentials;
    readonly onChunk?: (receivedBytes: number) => void;
  },
): Promise<{ readonly bytes: Uint8Array; readonly response: Response }> {
  const { label, fetchImpl, isOffline, signal, credentials, onChunk } = opts;
  if (signal?.aborted) throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
  if (isOffline()) {
    throw new HeavyAssetLoadError('OFFLINE_UNCACHED', `Cannot download ${label} while offline.`);
  }

  let response: Response;
  try {
    response = await fetchImpl(url, { ...(credentials ? { credentials } : {}), signal });
  } catch (error: unknown) {
    throw mapNetworkError(error, label, isOffline, signal, 'download');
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
      ? await readResponseBytes(response, signal, onChunk)
      : new Uint8Array(await response.arrayBuffer());
  } catch (error: unknown) {
    throw mapNetworkError(error, label, isOffline, signal, 'read');
  }
  if (signal?.aborted) throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
  if (!isValidPayload(url, response.headers, bytes)) {
    throw new HeavyAssetLoadError(
      'NETWORK_ERROR',
      `Downloaded ${label} payload was empty or corrupted.`,
    );
  }
  return { bytes, response };
}

async function readValidCachedEntry(cache: Cache | null, url: string): Promise<Uint8Array | null> {
  if (!cache) return null;
  let cached: Response | undefined;
  try {
    cached = await cache.match(url);
  } catch {
    return null;
  }
  if (!cached) return null;
  if (cached.ok && !isHtmlContentType(cached.headers)) {
    try {
      const bytes = new Uint8Array(await cached.arrayBuffer());
      if (isValidPayload(url, cached.headers, bytes)) return bytes;
    } catch {
      // Evict corrupted entry below.
    }
  }
  await deleteCacheSafe(cache, url);
  return null;
}

type AssetCacheListener = (url?: string) => void;
const assetCacheListeners = new Set<AssetCacheListener>();

export function subscribeAssetCacheChanges(listener: AssetCacheListener): () => void {
  assetCacheListeners.add(listener);
  return () => {
    assetCacheListeners.delete(listener);
  };
}

export function notifyAssetCacheChanged(url?: string): void {
  for (const listener of assetCacheListeners) {
    try {
      listener(url);
    } catch {
      // Isolate subscriber errors from cache writes.
    }
  }
}

export function isHeavyAssetAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof HeavyAssetLoadError && error.code === 'ABORTED')
  );
}

const hasZeroByteLengthHeader = (headers: Headers): boolean => {
  for (const name of ['x-tools-byte-length', 'content-length']) {
    const raw = headers.get(name)?.trim();
    if (raw !== undefined && raw.length > 0 && Number(raw) <= 0) return true;
  }
  return false;
};

export function isValidCachedAssetResponse(response: Response | undefined): boolean {
  return Boolean(
    response &&
    response.ok &&
    !isHtmlContentType(response.headers) &&
    !hasZeroByteLengthHeader(response.headers),
  );
}

export function isValidCachedPageResponse(response: Response | undefined): boolean {
  return Boolean(
    response &&
    response.ok &&
    !response.redirected &&
    isHtmlContentType(response.headers) &&
    !hasZeroByteLengthHeader(response.headers),
  );
}

async function collectCachedUrls(cache: Cache): Promise<ReadonlySet<string>> {
  const requests = await cache.keys();
  const keys = new Set<string>();
  for (const req of requests) {
    keys.add(req.url);
    try {
      const parsed = new URL(req.url);
      keys.add(parsed.pathname);
      const trimmed = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : '/';
      keys.add(trimmed);
      if (parsed.search) keys.add(`${parsed.pathname}${parsed.search}`);
    } catch {
      // Relative or non-URL request key already recorded verbatim
    }
  }
  return keys;
}

export async function inspectCachedOfflineEntries(options: {
  readonly routes: readonly string[];
  readonly assetUrls: readonly string[];
  readonly cacheStorage?: CacheStorage;
}): Promise<{
  readonly validRoutes: ReadonlySet<string>;
  readonly validAssets: ReadonlySet<string>;
}> {
  const storage = resolveCacheStorage(options.cacheStorage);
  if (!storage || (!options.routes.length && !options.assetUrls.length)) {
    return { validRoutes: new Set(), validAssets: new Set() };
  }
  try {
    const [hasPages, hasAssets] = await Promise.all([
      options.routes.length > 0 ? storage.has(TOOL_PAGES_CACHE_NAME) : false,
      options.assetUrls.length > 0 ? storage.has(HEAVY_ASSET_CACHE_NAME) : false,
    ]);
    if (!hasPages && !hasAssets) {
      return { validRoutes: new Set(), validAssets: new Set() };
    }
    const [pagesCache, assetsCache] = await Promise.all([
      hasPages ? storage.open(TOOL_PAGES_CACHE_NAME) : null,
      hasAssets ? storage.open(HEAVY_ASSET_CACHE_NAME) : null,
    ]);
    const [pageKeys, assetKeys] = await Promise.all([
      pagesCache ? collectCachedUrls(pagesCache) : null,
      assetsCache ? collectCachedUrls(assetsCache) : null,
    ]);
    const presentRoutes =
      pagesCache && pageKeys ? options.routes.filter((r) => pageKeys.has(r)) : [];
    const presentAssets =
      assetsCache && assetKeys ? options.assetUrls.filter((u) => assetKeys.has(u)) : [];
    const [routeHits, assetHits]: [readonly (string | null)[], readonly (string | null)[]] =
      await Promise.all([
        pagesCache && presentRoutes.length > 0
          ? Promise.all(
              presentRoutes.map(async (r) => {
                const hit = await pagesCache.match(r);
                if (!hit) return null;
                if (isValidCachedPageResponse(hit) && (await hit.arrayBuffer()).byteLength > 0)
                  return r;
                await deleteCacheSafe(pagesCache, r);
                return null;
              }),
            )
          : [],
        assetsCache && presentAssets.length > 0
          ? Promise.all(
              presentAssets.map(async (u) => {
                const hit = await assetsCache.match(u);
                if (!hit) return null;
                if (isValidCachedAssetResponse(hit)) return u;
                await deleteCacheSafe(assetsCache, u);
                return null;
              }),
            )
          : [],
      ]);
    return {
      validRoutes: new Set(routeHits.filter((r): r is string => r !== null)),
      validAssets: new Set(assetHits.filter((u): u is string => u !== null)),
    };
  } catch {
    return { validRoutes: new Set(), validAssets: new Set() };
  }
}

export async function warmOfflineEntries(options: {
  readonly routes: readonly string[];
  readonly assets: readonly { readonly url: string; readonly bytes: number }[];
  readonly cacheStorage?: CacheStorage;
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: OfflineWarmupProgress) => void;
}): Promise<{ readonly cachedCount: number; readonly totalBytes: number }> {
  const storage = resolveCacheStorage(options.cacheStorage);
  if (!storage) throw new Error('Cache Storage is not available in this browser context.');
  const [pagesCache, assetsCache] = await Promise.all([
    storage.open(TOOL_PAGES_CACHE_NAME),
    storage.open(HEAVY_ASSET_CACHE_NAME),
  ]);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const uniqueRoutes = [...new Set(options.routes)];
  const uniqueAssets = [...new Map(options.assets.map((a) => [a.url, a])).values()];
  const total = uniqueRoutes.length + uniqueAssets.length;
  const totalBytes = uniqueAssets.reduce((sum, a) => sum + a.bytes, 0);
  let completed = 0;
  let completedBytes = 0;
  const report = () => options.onProgress?.({ completed, total, completedBytes, totalBytes });
  report();

  for (const url of uniqueRoutes) {
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const res = await fetchImpl(url, { cache: 'no-cache', signal: options.signal });
    if (!isValidCachedPageResponse(res)) throw new Error(`Failed to download ${url}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength === 0) throw new Error(`Failed to download ${url}: empty response`);
    await pagesCache.put(url, createCacheableAssetResponse(bytes, res));
    completed += 1;
    report();
  }
  for (const asset of uniqueAssets) {
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    await cacheValidatedAssetInCache(assetsCache, asset.url, {
      fetchImpl,
      signal: options.signal,
      isOffline: () => false,
    });
    completed += 1;
    completedBytes += asset.bytes;
    report();
  }
  return { cachedCount: total, totalBytes };
}

export async function readCachedJson(
  url: string,
  options: CachedJsonOptions = {},
): Promise<unknown> {
  const storage = resolveCacheStorage(options.cacheStorage);
  const cacheName = options.cacheName ?? TOOL_PAGES_CACHE_NAME;
  if (!storage) return null;
  try {
    if (!(await storage.has(cacheName))) return null;
    const cache = await storage.open(cacheName);
    const cached = await cache.match(url);
    if (!cached?.ok || cached.redirected || isHtmlContentType(cached.headers)) return null;
    return await cached.json();
  } catch {
    return null;
  }
}

export async function putCachedJson(
  url: string,
  jsonText: string,
  options: CachedJsonOptions = {},
): Promise<void> {
  const cache = await openCacheSafe(
    resolveCacheStorage(options.cacheStorage),
    options.cacheName ?? TOOL_PAGES_CACHE_NAME,
  );
  if (!cache) return;
  const resp = new Response(jsonText, {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  await cache.put(url, resp).catch(() => {});
}

export function getHeavyAssetsTotalBytes(assets: readonly HeavyAssetDescriptor[]): number {
  return assets.reduce((total, asset) => total + Math.max(0, asset.bytes), 0);
}

export async function isHeavyAssetSetCached(
  assets: readonly HeavyAssetDescriptor[],
  options: HeavyAssetCacheCheckOptions = {},
): Promise<boolean> {
  if (assets.length === 0) return true;
  for (const asset of assets) assertSameOriginAssetUrl(asset.url);
  const cache = await openCacheSafe(
    resolveCacheStorage(options.cacheStorage),
    options.cacheName ?? HEAVY_ASSET_CACHE_NAME,
  );
  if (!cache) return false;
  for (const asset of assets) {
    let hit: Response | undefined;
    try {
      hit = await cache.match(asset.url);
    } catch {
      hit = undefined;
    }
    if (!isValidCachedAssetResponse(hit)) return false;
  }
  return true;
}

async function putCacheAndNotify(
  cache: Cache | null,
  url: string,
  bytes: Uint8Array,
  response: Response,
): Promise<void> {
  if (!cache) return;
  try {
    await cache.put(url, createCacheableAssetResponse(bytes, response));
  } catch {
    // Ignore SecurityError / QuotaExceededError so active sessions degrade cleanly.
  }
  notifyAssetCacheChanged(url);
}

async function cacheValidatedAssetInCache(
  cache: Cache | null,
  url: string,
  options: CacheValidatedAssetOptions = {},
): Promise<CacheValidatedAssetResult> {
  assertSameOriginAssetUrl(url);
  if (options.signal?.aborted) throw new HeavyAssetLoadError('ABORTED', 'Download cancelled.');
  if (options.forceRefresh) {
    await deleteCacheSafe(cache, url);
  } else {
    const existing = await readValidCachedEntry(cache, url);
    if (existing) return { fetched: false, byteLength: existing.byteLength };
  }
  const { bytes, response } = await fetchValidatedAssetPayload(url, {
    label: options.label ?? url,
    fetchImpl: options.fetchImpl ?? globalThis.fetch,
    isOffline: options.isOffline ?? defaultIsOffline,
    signal: options.signal,
    onChunk: options.onChunk,
  });
  await putCacheAndNotify(cache, url, bytes, response);
  return { fetched: true, byteLength: bytes.byteLength };
}

export async function cacheValidatedAsset(
  url: string,
  options: CacheValidatedAssetOptions = {},
): Promise<CacheValidatedAssetResult> {
  const cache = await openCacheSafe(
    resolveCacheStorage(options.cacheStorage),
    options.cacheName ?? HEAVY_ASSET_CACHE_NAME,
  );
  return cacheValidatedAssetInCache(cache, url, options);
}

export async function loadCachedAssetBytes(
  url: string,
  options: LoadCachedAssetBytesOptions = {},
): Promise<Uint8Array> {
  assertSameOriginAssetUrl(url, false);
  const cache = await openCacheSafe(
    resolveCacheStorage(options.cacheStorage),
    options.cacheName ?? HEAVY_ASSET_CACHE_NAME,
  );
  const cached = await readValidCachedEntry(cache, url);
  if (cached) return cached;
  const { bytes, response } = await fetchValidatedAssetPayload(url, {
    label: options.label ?? url,
    fetchImpl: options.fetchImpl ?? globalThis.fetch,
    isOffline: options.isOffline ?? defaultIsOffline,
    signal: options.signal,
    credentials: 'same-origin',
  });
  if (url.startsWith('/assets/')) await putCacheAndNotify(cache, url, bytes, response);
  return bytes;
}

export async function ensureHeavyAssetsCached(
  assets: readonly HeavyAssetDescriptor[],
  options: EnsureHeavyAssetsOptions = {},
): Promise<EnsureHeavyAssetsResult> {
  for (const asset of assets) assertSameOriginAssetUrl(asset.url);
  const totalAssets = assets.length;
  const totalBytes = getHeavyAssetsTotalBytes(assets);
  const cache = await openCacheSafe(
    resolveCacheStorage(options.cacheStorage),
    options.cacheName ?? HEAVY_ASSET_CACHE_NAME,
  );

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
    const result = await cacheValidatedAssetInCache(cache, asset.url, {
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
