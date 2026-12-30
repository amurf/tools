import type { DistGraph } from './dist-graph.mjs';
import type { HeavyAssetsManifest } from './fetch-heavy-assets.mjs';

export interface OfflineManifestToolRef {
  readonly id: string;
  readonly route: string;
  readonly name: string;
}

export interface OfflineAssetEntry {
  readonly url: string;
  readonly bytes: number;
}

export interface IndexedToolOfflineEntry {
  readonly toolId: string;
  readonly name: string;
  readonly route: string;
  readonly assetIndexes: readonly number[];
  readonly binaryBytes: number;
  readonly totalBytes: number;
}

export interface IndexedStandardOfflineTier {
  readonly routes: readonly string[];
  readonly assetIndexes: readonly number[];
  readonly totalBytes: number;
  readonly tools: readonly IndexedToolOfflineEntry[];
}

export interface TwoTierOfflineManifest {
  readonly version: 3;
  readonly heavyThresholdBytes: number;
  readonly assets: readonly OfflineAssetEntry[];
  readonly standard: IndexedStandardOfflineTier;
  readonly heavy: readonly IndexedToolOfflineEntry[];
}

export declare const HEAVY_ASSET_THRESHOLD_BYTES: number;
export declare const MAX_SINGLE_ASSET_RAW_BYTES: number;
export declare const BINARY_MODEL_ASSET_RE: RegExp;
export declare const OFFLINE_CACHEABLE_ASSET_RE: RegExp;

export declare function toToolChunkName(pkgSlug: string): string;
export declare function deriveToolPackageByRoute(
  routesSource: string,
  tools?: readonly Pick<OfflineManifestToolRef, 'id' | 'route'>[],
): Map<string, string>;
export declare function matchesToolChunkForPackage(
  fileName: string,
  pkgName: string,
  allPkgNames: Iterable<string>,
): boolean;
export declare function routeToHtmlFile(route: string): string;
export declare function listFilesRecursive(dir: string): string[];
export declare function buildTwoTierOfflineManifest(options: {
  readonly distDir: string;
  readonly tools: readonly OfflineManifestToolRef[];
  readonly heavyAssetsManifest?: HeavyAssetsManifest;
  readonly routesSource?: string;
  readonly distGraph?: DistGraph | null;
}): TwoTierOfflineManifest;

export declare function checkSingleAssetCeiling(distDir: string, maxBytes?: number): string[];

export declare function verifyTwoTierOfflineManifest(options: {
  readonly distDir: string;
  readonly manifest: unknown;
  readonly tools: readonly OfflineManifestToolRef[];
  readonly heavyAssetsManifest?: HeavyAssetsManifest;
  readonly swPrecacheUrls?: readonly string[];
  readonly routesSource?: string;
  readonly distGraph?: DistGraph | null;
}): string[];
