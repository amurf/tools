export interface HeavyAssetManifestEntry {
  readonly id: string;
  readonly toolId: string;
  readonly label: string;
  readonly fileName: string;
  readonly url: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly license: string;
}

export interface HeavyAssetsManifest {
  readonly version: 1;
  readonly assets: readonly HeavyAssetManifestEntry[];
}

export interface FetchHeavyAssetsOptions {
  readonly manifestPath?: string;
  readonly cacheDir?: string;
  readonly outputDir?: string;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: (message: string) => void;
}

export interface FetchHeavyAssetsResult {
  readonly fetched: readonly string[];
  readonly cached: readonly string[];
  readonly totalBytes: number;
}

export declare const MAX_HEAVY_ASSET_BYTES: number;
export declare const DEFAULT_MANIFEST_PATH: string;
export declare const DEFAULT_CACHE_DIR: string;
export declare const DEFAULT_OUTPUT_DIR: string;

export declare function sha256Hex(bytes: Uint8Array): string;
export declare function parseHeavyAssetsManifest(raw: unknown): HeavyAssetsManifest;
export declare function readHeavyAssetsManifest(manifestPath?: string): HeavyAssetsManifest;
export declare function fetchHeavyAssets(
  options?: FetchHeavyAssetsOptions,
): Promise<FetchHeavyAssetsResult>;
