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

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isNonNeg = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function parseAssetPool(raw: unknown): readonly OfflineAssetEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error('Malformed offline asset manifest: assets must be an array.');
  }
  return raw.map((item) => {
    if (!isObj(item) || typeof item.url !== 'string' || !isNonNeg(item.bytes)) {
      throw new Error('Malformed offline asset manifest entry.');
    }
    return { url: item.url, bytes: item.bytes };
  });
}

function resolveAssetIndexes(
  raw: unknown,
  pool: readonly OfflineAssetEntry[],
  label: string,
): readonly OfflineAssetEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error(`Malformed offline asset manifest: ${label} must be an array.`);
  }
  return raw.map((idx) => {
    const resolved = typeof idx === 'number' && Number.isInteger(idx) ? pool[idx] : undefined;
    if (!resolved) {
      throw new Error(`Malformed offline asset manifest: invalid asset index in ${label}.`);
    }
    return resolved;
  });
}

function parseToolEntries(
  raw: unknown,
  label: string,
  pool: readonly OfflineAssetEntry[],
): readonly ToolOfflineEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error(`Malformed offline asset manifest: ${label} must be an array.`);
  }
  return raw.map((item) => {
    if (
      !isObj(item) ||
      typeof item.toolId !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.route !== 'string' ||
      !isNonNeg(item.binaryBytes) ||
      !isNonNeg(item.totalBytes)
    ) {
      throw new Error(`Malformed ${label} offline tool entry.`);
    }
    return {
      toolId: item.toolId,
      name: item.name,
      route: item.route,
      assets: resolveAssetIndexes(item.assetIndexes, pool, `${label}[${item.toolId}]`),
      binaryBytes: item.binaryBytes,
      totalBytes: item.totalBytes,
    };
  });
}

export function parseOfflineAssetsManifest(raw: unknown): OfflineAssetsManifest {
  if (!isObj(raw)) throw new Error('Invalid offline asset manifest.');
  if (raw.version !== OFFLINE_MANIFEST_VERSION || !isNonNeg(raw.heavyThresholdBytes)) {
    throw new Error('Malformed offline asset manifest version.');
  }
  if (!isObj(raw.standard)) {
    throw new Error('Malformed offline asset manifest: missing standard tier.');
  }
  const { routes, totalBytes, tools: toolsRaw, assetIndexes } = raw.standard;
  if (
    !Array.isArray(routes) ||
    !routes.every((r): r is string => typeof r === 'string') ||
    !isNonNeg(totalBytes)
  ) {
    throw new Error('Malformed offline asset manifest standard tier.');
  }
  const pool = parseAssetPool(raw.assets);
  return {
    version: OFFLINE_MANIFEST_VERSION,
    heavyThresholdBytes: raw.heavyThresholdBytes,
    standard: {
      routes,
      assets: resolveAssetIndexes(assetIndexes, pool, 'standard.assetIndexes'),
      totalBytes,
      tools: toolsRaw === undefined ? [] : parseToolEntries(toolsRaw, 'standard.tools', pool),
    },
    heavy: parseToolEntries(raw.heavy, 'heavy', pool),
  };
}

export function serializeOfflineAssetsManifest(
  manifest: OfflineAssetsManifest,
): SerializedOfflineAssetsManifestV3 {
  const pool: OfflineAssetEntry[] = [];
  const indexByUrl = new Map<string, number>();

  const intern = (entries: readonly OfflineAssetEntry[]): readonly number[] =>
    entries.map(({ url, bytes }) => {
      let idx = indexByUrl.get(url);
      if (idx === undefined) {
        idx = pool.length;
        indexByUrl.set(url, idx);
        pool.push({ url, bytes });
      }
      return idx;
    });

  const serializeTools = (tools: readonly ToolOfflineEntry[]): SerializedOfflineToolEntryV3[] =>
    tools.map(({ toolId, name, route, assets, binaryBytes, totalBytes }) => ({
      toolId,
      name,
      route,
      assetIndexes: intern(assets),
      binaryBytes,
      totalBytes,
    }));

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
