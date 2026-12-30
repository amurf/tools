export const OFFLINE_MANIFEST_VERSION = 3 as const;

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
  readonly version: typeof OFFLINE_MANIFEST_VERSION;
  readonly heavyThresholdBytes: number;
  readonly standard: StandardOfflineTier;
  readonly heavy: readonly HeavyToolOfflineEntry[];
}

export interface SerializedOfflineToolEntryV3 {
  readonly toolId: string;
  readonly name: string;
  readonly route: string;
  readonly assetIndexes: readonly number[];
  readonly binaryBytes: number;
  readonly totalBytes: number;
}

export interface SerializedOfflineAssetsManifestV3 {
  readonly version: typeof OFFLINE_MANIFEST_VERSION;
  readonly heavyThresholdBytes: number;
  readonly assets: readonly OfflineAssetEntry[];
  readonly standard: {
    readonly routes: readonly string[];
    readonly assetIndexes: readonly number[];
    readonly totalBytes: number;
    readonly tools: readonly SerializedOfflineToolEntryV3[];
  };
  readonly heavy: readonly SerializedOfflineToolEntryV3[];
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function parseAssetPool(raw: unknown): readonly OfflineAssetEntry[] {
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
  pool: readonly OfflineAssetEntry[],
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
    const assets = resolveAssetIndexes(
      Reflect.get(item, 'assetIndexes'),
      pool,
      `${label}[${toolId}]`,
    );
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

/**
 * Parses and validates the canonical v3 `offline-assets.json` schema (deduplicated asset pool +
 * per-tool indexes). Rejects legacy v2 manifests so stale Cache Storage copies refresh online.
 */
export function parseOfflineAssetsManifest(raw: unknown): OfflineAssetsManifest {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Invalid offline asset manifest.');
  }
  const version: unknown = Reflect.get(raw, 'version');
  const heavyThresholdBytes: unknown = Reflect.get(raw, 'heavyThresholdBytes');
  const standardRaw: unknown = Reflect.get(raw, 'standard');
  const heavyRaw: unknown = Reflect.get(raw, 'heavy');

  if (version !== OFFLINE_MANIFEST_VERSION || !isNonNegativeNumber(heavyThresholdBytes)) {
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

  const pool = parseAssetPool(Reflect.get(raw, 'assets'));
  const standardAssets = resolveAssetIndexes(
    Reflect.get(standardRaw, 'assetIndexes'),
    pool,
    'standard.assetIndexes',
  );

  return {
    version: OFFLINE_MANIFEST_VERSION,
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

/**
 * Serializes a resolved `OfflineAssetsManifest` back into the canonical deduplicated v3 wire
 * payload so cached manifests and test fixtures share one exact format.
 */
export function serializeOfflineAssetsManifest(
  manifest: OfflineAssetsManifest,
): SerializedOfflineAssetsManifestV3 {
  const pool: OfflineAssetEntry[] = [];
  const indexByUrl = new Map<string, number>();

  function intern(entries: readonly OfflineAssetEntry[]): readonly number[] {
    const indexes: number[] = [];
    for (const entry of entries) {
      let idx = indexByUrl.get(entry.url);
      if (idx === undefined) {
        idx = pool.length;
        indexByUrl.set(entry.url, idx);
        pool.push({ url: entry.url, bytes: entry.bytes });
      }
      indexes.push(idx);
    }
    return indexes;
  }

  function serializeTools(
    tools: readonly ToolOfflineEntry[],
  ): readonly SerializedOfflineToolEntryV3[] {
    return tools.map((tool) => ({
      toolId: tool.toolId,
      name: tool.name,
      route: tool.route,
      assetIndexes: intern(tool.assets),
      binaryBytes: tool.binaryBytes,
      totalBytes: tool.totalBytes,
    }));
  }

  const standardAssetIndexes = intern(manifest.standard.assets);
  const standardTools = serializeTools(manifest.standard.tools);
  const heavy = serializeTools(manifest.heavy);

  return {
    version: OFFLINE_MANIFEST_VERSION,
    heavyThresholdBytes: manifest.heavyThresholdBytes,
    assets: pool,
    standard: {
      routes: [...manifest.standard.routes],
      assetIndexes: standardAssetIndexes,
      totalBytes: manifest.standard.totalBytes,
      tools: standardTools,
    },
    heavy,
  };
}
