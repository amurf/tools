interface OfflineAssetsManifest {
  readonly routes: readonly string[];
  readonly assets: readonly string[];
}

export interface WarmupProgress {
  readonly completed: number;
  readonly total: number;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function parseManifest(raw: unknown): OfflineAssetsManifest {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Invalid offline asset manifest.');
  }
  const routes: unknown = Reflect.get(raw, 'routes');
  const assets: unknown = Reflect.get(raw, 'assets');
  if (!isStringArray(routes) || !isStringArray(assets)) {
    throw new Error('Malformed offline asset manifest.');
  }
  return { routes, assets };
}

/**
 * Fetches and populates Cache Storage for all 4 Tools' static routes, lazy JS/CSS chunks,
 * Web Workers, and WASM binaries (`hash-wasm`, `@jsquash/*`, `pdfjs-dist`).
 * Never calls `navigator.storage.persist()`.
 */
export async function warmUpAllToolsForOffline(options: {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: WarmupProgress) => void;
}): Promise<{ readonly cachedCount: number }> {
  if (typeof caches === 'undefined') {
    throw new Error('Cache Storage is not available in this browser context.');
  }

  const manifestResp = await fetch('/offline-assets.json', {
    cache: 'no-cache',
    signal: options.signal,
  });
  if (!manifestResp.ok) {
    throw new Error('Could not load offline asset list.');
  }
  const manifest = parseManifest(await manifestResp.json());

  const [pagesCache, assetsCache] = await Promise.all([
    caches.open('suite-tool-pages'),
    caches.open('suite-lazy-assets'),
  ]);

  const queue: readonly { readonly url: string; readonly cache: Cache }[] = [
    ...manifest.routes.map((url) => ({ url, cache: pagesCache })),
    ...manifest.assets.map((url) => ({ url, cache: assetsCache })),
  ];

  const total = queue.length;
  let completed = 0;
  options.onProgress?.({ completed, total });

  for (const entry of queue) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const existing = await entry.cache.match(entry.url);
    if (!existing) {
      const response = await fetch(entry.url, { signal: options.signal });
      if (!response.ok) {
        throw new Error(`Failed to download ${entry.url}`);
      }
      await entry.cache.put(entry.url, response.clone());
    }
    completed += 1;
    options.onProgress?.({ completed, total });
  }

  return { cachedCount: total };
}
