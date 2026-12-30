export declare const DIST_GRAPH_VERSION: 1;
export declare const BINARY_MODEL_ASSET_RE: RegExp;
export declare const OFFLINE_CACHEABLE_ASSET_RE: RegExp;
export declare const JS_LIKE_ASSET_RE: RegExp;

export interface DistGraphChunkNode {
  readonly fileName: string;
  readonly isEntry: boolean;
  readonly imports: readonly string[];
  readonly dynamicImports: readonly string[];
  readonly importedCss: readonly string[];
  readonly importedAssets: readonly string[];
  readonly referencedAssets: readonly string[];
  readonly toolPackage: string | null;
  readonly isHelperChunk: boolean;
}

export interface DistGraph {
  readonly version: 1;
  readonly toolPackagesByRoute: Readonly<Record<string, string>>;
  readonly chunks: Readonly<Record<string, DistGraphChunkNode>>;
}

export declare function extractHtmlAssetUrls(html: string): string[];
export declare function extractHtmlFileAssetUrls(htmlPath: string): string[];
export declare function collectShellEntryChunks(distDir: string): Set<string>;
export declare function extractDistGraphFromBundle(
  bundle: Readonly<Record<string, unknown>>,
  options?: { readonly toolPackagesByRoute?: Readonly<Record<string, string>> },
): DistGraph;
export declare function writeDistGraph(graphPath: string, graph: DistGraph): void;
export declare function readDistGraph(graphPath: string): DistGraph | null;
export declare function collectTransitiveStaticJsFiles(
  entryFilePaths: Iterable<string>,
  assetsDir: string,
  options?: {
    readonly excludeNames?: ReadonlySet<string>;
    readonly graph?: DistGraph | null;
  },
): Set<string>;
export declare function collectReachableToolAssets(
  entryChunks: readonly string[],
  options: {
    readonly assetsDir: string;
    readonly assetSizes: ReadonlyMap<string, number>;
    readonly shellEntryChunks: ReadonlySet<string>;
    readonly graph?: DistGraph | null;
  },
): Set<string>;
export declare function getToolEntryChunksFromGraph(
  graph: DistGraph | null | undefined,
  pkgName: string,
): string[];
export declare function getSharedToolHelperChunksFromGraph(
  graph: DistGraph | null | undefined,
): string[];
