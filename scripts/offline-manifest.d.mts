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

export interface TwoTierOfflineManifest {
  readonly version: 2;
  readonly heavyThresholdBytes: number;
  readonly standard: StandardOfflineTier;
  readonly heavy: readonly HeavyToolOfflineEntry[];
}

export declare const HEAVY_ASSET_THRESHOLD_BYTES: number;
export declare const MAX_SINGLE_ASSET_RAW_BYTES: number;
export declare const BINARY_MODEL_ASSET_RE: RegExp;
export declare const OFFLINE_CACHEABLE_ASSET_RE: RegExp;

export declare function deriveToolPackageByRoute(routesSource: string): Map<string, string>;
export declare function routeToHtmlFile(route: string): string;
export declare function listFilesRecursive(dir: string): string[];
export declare function buildTwoTierOfflineManifest(options: {
  readonly distDir: string;
  readonly tools: readonly OfflineManifestToolRef[];
  readonly heavyAssetsManifest?: HeavyAssetsManifest;
  readonly routesSource?: string;
}): TwoTierOfflineManifest;

export declare function checkSingleAssetCeiling(distDir: string, maxBytes?: number): string[];

export declare function verifyTwoTierOfflineManifest(options: {
  readonly distDir: string;
  readonly manifest: unknown;
  readonly tools: readonly OfflineManifestToolRef[];
  readonly heavyAssetsManifest?: HeavyAssetsManifest;
  readonly swPrecacheUrls?: readonly string[];
  readonly routesSource?: string;
}): string[];
