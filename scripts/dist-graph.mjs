import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const DIST_GRAPH_VERSION = 1;
export const BINARY_MODEL_ASSET_RE = /\.(?:wasm|onnx|traineddata|bin|ort|gz)$/i;
export const OFFLINE_CACHEABLE_ASSET_RE = /\.(?:m?js|css|wasm|woff2|onnx|traineddata|bin|ort|gz)$/i;
export const JS_LIKE_ASSET_RE = /\.m?js$/i;

const HTML_ASSET_HREF_RE = /\b(?:src|href)=["'](\/assets\/[^"']+)["']/gi;
const STATIC_IMPORT_RE = /(?:from|import)\s*["']\.\/([^"']+\.m?js)["']/g;
const ASSET_REF_RE =
  /["'`](?:\.\/|\/assets\/|assets\/)([A-Za-z0-9_.-]+\.(?:m?js|css|wasm|woff2|onnx|traineddata|bin|ort|gz))["'`]/g;

function normalizeId(id) {
  return String(id).replace(/\\/g, '/');
}

function toAssetBase(filePath) {
  return path.basename(normalizeId(filePath));
}

function sortStrings(values) {
  return [...values].toSorted((a, b) => a.localeCompare(b));
}

function isRecord(value) {
  return typeof value === 'object' && value !== null;
}

/**
 * Extracts all `/assets/...` URLs referenced via `src=` or `href=` in an HTML string.
 * @param {string} html
 * @returns {string[]}
 */
export function extractHtmlAssetUrls(html) {
  const assets = [];
  let match;
  HTML_ASSET_HREF_RE.lastIndex = 0;
  while ((match = HTML_ASSET_HREF_RE.exec(html)) !== null) {
    if (match[1]) assets.push(match[1]);
  }
  return assets;
}

/**
 * Extracts all `/assets/...` URLs from an HTML file on disk.
 * @param {string} htmlPath
 * @returns {string[]}
 */
export function extractHtmlFileAssetUrls(htmlPath) {
  if (!existsSync(htmlPath)) return [];
  return extractHtmlAssetUrls(readFileSync(htmlPath, 'utf8'));
}

/**
 * Collects the JS chunk basenames eagerly referenced by `index.html` and `about.html`.
 * @param {string} distDir
 * @returns {Set<string>}
 */
export function collectShellEntryChunks(distDir) {
  const shellChunks = new Set();
  for (const page of ['index.html', 'about.html']) {
    for (const assetUrl of extractHtmlFileAssetUrls(path.join(distDir, page))) {
      const base = path.basename(assetUrl);
      if (JS_LIKE_ASSET_RE.test(base)) {
        shellChunks.add(base);
      }
    }
  }
  return shellChunks;
}

/**
 * Extracts a structured build artifact graph directly from Rolldown/Vite's `OutputBundle`
 * during `generateBundle` so downstream scripts never regex-scrape minified `__vite__mapDeps`
 * or raw `toolLoaders.ts` source.
 *
 * @param {Record<string, unknown>} bundle
 * @param {{ toolPackagesByRoute?: Readonly<Record<string, string>> }} [options]
 */
export function extractDistGraphFromBundle(bundle, options = {}) {
  /** @type {Record<string, {
   *   fileName: string,
   *   isEntry: boolean,
   *   imports: string[],
   *   dynamicImports: string[],
   *   importedCss: string[],
   *   importedAssets: string[],
   *   referencedAssets: string[],
   *   toolPackage: string | null,
   *   isHelperChunk: boolean,
   * }>} */
  const chunks = {};

  for (const item of Object.values(bundle)) {
    if (!isRecord(item) || item.type !== 'chunk' || typeof item.fileName !== 'string') {
      continue;
    }
    const baseName = toAssetBase(item.fileName);
    const facade = typeof item.facadeModuleId === 'string' ? normalizeId(item.facadeModuleId) : '';
    const moduleIds = Array.isArray(item.moduleIds)
      ? item.moduleIds.map((id) => normalizeId(id))
      : [];

    const toolMatch = facade.match(/\/packages\/tools\/(tool-[^/]+)\//);
    const toolPackage = toolMatch?.[1] ?? null;

    const isHelperChunk =
      /\/apps\/web\/src\/(?:components\/ToolOfflineCue\.vue|offline-ui\.ts)$/.test(facade) ||
      moduleIds.some((id) =>
        /\/apps\/web\/src\/(?:components\/ToolOfflineCue\.vue|offline-ui\.ts)$/.test(id),
      );

    const imports = Array.isArray(item.imports)
      ? sortStrings(new Set(item.imports.map((dep) => toAssetBase(dep))))
      : [];
    const dynamicImports = Array.isArray(item.dynamicImports)
      ? sortStrings(new Set(item.dynamicImports.map((dep) => toAssetBase(dep))))
      : [];

    const viteMeta = isRecord(item.viteMetadata) ? item.viteMetadata : null;
    const importedCss =
      viteMeta && viteMeta.importedCss instanceof Set
        ? sortStrings([...viteMeta.importedCss].map((dep) => toAssetBase(dep)))
        : [];
    const importedAssets =
      viteMeta && viteMeta.importedAssets instanceof Set
        ? sortStrings([...viteMeta.importedAssets].map((dep) => toAssetBase(dep)))
        : [];

    // Capture worker/WASM asset string refs emitted by `?url` / `new URL(...)` in chunk code.
    const referencedAssets = new Set();
    if (typeof item.code === 'string') {
      ASSET_REF_RE.lastIndex = 0;
      let match;
      while ((match = ASSET_REF_RE.exec(item.code)) !== null) {
        if (match[1]) referencedAssets.add(match[1]);
      }
    }

    chunks[baseName] = {
      fileName: baseName,
      isEntry: Boolean(item.isEntry),
      imports,
      dynamicImports,
      importedCss,
      importedAssets,
      referencedAssets: sortStrings(referencedAssets),
      toolPackage,
      isHelperChunk,
    };
  }

  /** @type {Record<string, string>} */
  const toolPackagesByRoute = {};
  if (isRecord(options.toolPackagesByRoute)) {
    for (const [route, pkg] of Object.entries(options.toolPackagesByRoute)) {
      if (typeof pkg === 'string' && pkg.length > 0) {
        toolPackagesByRoute[route] = pkg;
      }
    }
  }

  return {
    version: DIST_GRAPH_VERSION,
    toolPackagesByRoute,
    chunks,
  };
}

/**
 * Writes the non-deployed dist graph outside `dist/` (e.g. `apps/web/.cache/dist-graph.json`).
 * @param {string} graphPath
 * @param {ReturnType<typeof extractDistGraphFromBundle>} graph
 */
export function writeDistGraph(graphPath, graph) {
  mkdirSync(path.dirname(graphPath), { recursive: true });
  writeFileSync(graphPath, JSON.stringify(graph, null, 2));
}

/**
 * Reads a previously emitted dist graph JSON if present and valid; returns `null` otherwise.
 * @param {string} graphPath
 * @returns {ReturnType<typeof extractDistGraphFromBundle> | null}
 */
export function readDistGraph(graphPath) {
  if (!existsSync(graphPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(graphPath, 'utf8'));
    if (isRecord(parsed) && parsed.version === DIST_GRAPH_VERSION && isRecord(parsed.chunks)) {
      return {
        version: DIST_GRAPH_VERSION,
        toolPackagesByRoute: isRecord(parsed.toolPackagesByRoute) ? parsed.toolPackagesByRoute : {},
        chunks: parsed.chunks,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Collects all transitively static-imported JS files starting from `entryFilePaths`.
 * Uses structured Rolldown `graph.chunks[name].imports` when available and falls back to
 * static ES import parsing for synthetic fixtures without a Vite build graph.
 *
 * @param {Iterable<string>} entryFilePaths
 * @param {string} assetsDir
 * @param {{ excludeNames?: ReadonlySet<string>, graph?: ReturnType<typeof extractDistGraphFromBundle> | null }} [options]
 * @returns {Set<string>}
 */
export function collectTransitiveStaticJsFiles(
  entryFilePaths,
  assetsDir,
  { excludeNames = new Set(), graph = null } = {},
) {
  const visited = new Set();
  const queue = [];

  for (const filePath of entryFilePaths) {
    if (!visited.has(filePath)) {
      visited.add(filePath);
      queue.push(filePath);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;
    const baseName = path.basename(current);
    const graphNode = graph?.chunks?.[baseName];

    /** @type {string[]} */
    let staticDeps;
    if (graphNode) {
      staticDeps = graphNode.imports;
    } else if (existsSync(current)) {
      const code = readFileSync(current, 'utf8');
      staticDeps = [];
      STATIC_IMPORT_RE.lastIndex = 0;
      let match;
      while ((match = STATIC_IMPORT_RE.exec(code)) !== null) {
        if (match[1]) staticDeps.push(match[1]);
      }
    } else {
      staticDeps = [];
    }

    for (const targetName of staticDeps) {
      if (excludeNames.has(targetName)) continue;
      const targetPath = path.join(assetsDir, targetName);
      if (existsSync(targetPath) && !visited.has(targetPath)) {
        visited.add(targetPath);
        queue.push(targetPath);
      }
    }
  }

  return visited;
}

/**
 * Legacy fallback for synthetic test fixtures without a Rolldown `dist-graph.json`:
 * extracts Vite `__vite__mapDeps` preload edges from Shell entry chunks.
 */
function extractVitePreloadDepsFallback(assetsDir, shellEntryChunks, assetSizes) {
  const depsByChunk = new Map();
  const scanChunks = new Set(shellEntryChunks);
  for (const fileName of assetSizes.keys()) {
    if (/^toolRoute-.*\.m?js$/i.test(fileName)) {
      scanChunks.add(fileName);
    }
  }

  for (const shellChunk of scanChunks) {
    const fullPath = path.join(assetsDir, shellChunk);
    if (!existsSync(fullPath)) continue;
    const source = readFileSync(fullPath, 'utf8');

    const mapDepsMatch = /__vite__mapDeps[\s\S]*?\[((?:\s*["'`][^"'`]+["'`]\s*,?)+)\]/.exec(source);
    if (!mapDepsMatch?.[1]) continue;

    const depTable = [...mapDepsMatch[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((m) =>
      path.basename(m[1]),
    );

    const preloadCallRegex =
      /import\(\s*["'`]\.\/([^"'`]+\.m?js)["'`]\s*\)\s*,\s*__vite__mapDeps\(\s*\[([^\]]*)\]\s*\)/g;
    let callMatch;
    while ((callMatch = preloadCallRegex.exec(source)) !== null) {
      const chunkName = callMatch[1];
      const indicesRaw = callMatch[2];
      if (!chunkName || !indicesRaw) continue;
      const deps = depsByChunk.get(chunkName) ?? new Set();
      for (const idxMatch of indicesRaw.matchAll(/\d+/g)) {
        const idx = Number.parseInt(idxMatch[0], 10);
        const depFile = depTable[idx];
        if (depFile && assetSizes.has(depFile) && !shellEntryChunks.has(depFile)) {
          deps.add(depFile);
        }
      }
      depsByChunk.set(chunkName, deps);
    }
  }

  return depsByChunk;
}

/**
 * Traverses all reachable cacheable assets (JS, CSS, WASM, models) from `entryChunks`.
 * Uses Rolldown's structured `dist-graph.json` (`imports`, `dynamicImports`, `importedCss`,
 * `importedAssets`, `referencedAssets`) whenever available, avoiding `__vite__mapDeps` scraping.
 *
 * @param {readonly string[]} entryChunks
 * @param {{
 *   assetsDir: string,
 *   assetSizes: ReadonlyMap<string, number>,
 *   shellEntryChunks: ReadonlySet<string>,
 *   graph?: ReturnType<typeof extractDistGraphFromBundle> | null,
 * }} options
 * @returns {Set<string>}
 */
export function collectReachableToolAssets(
  entryChunks,
  { assetsDir, assetSizes, shellEntryChunks, graph = null },
) {
  const reached = new Set();
  const queue = [];

  function enqueue(fileName) {
    if (!assetSizes.has(fileName) || shellEntryChunks.has(fileName) || reached.has(fileName)) {
      return;
    }
    reached.add(fileName);
    if (JS_LIKE_ASSET_RE.test(fileName)) {
      queue.push(fileName);
    }
  }

  const fallbackPreloadDeps = graph
    ? null
    : extractVitePreloadDepsFallback(assetsDir, shellEntryChunks, assetSizes);

  for (const chunk of entryChunks) {
    enqueue(chunk);
    if (fallbackPreloadDeps) {
      for (const dep of fallbackPreloadDeps.get(chunk) ?? []) {
        enqueue(dep);
      }
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || !JS_LIKE_ASSET_RE.test(current)) continue;

    const graphNode = graph?.chunks?.[current];
    if (graphNode) {
      for (const dep of graphNode.imports) enqueue(dep);
      for (const dep of graphNode.dynamicImports) enqueue(dep);
      for (const dep of graphNode.importedCss) enqueue(dep);
      for (const dep of graphNode.importedAssets) enqueue(dep);
      for (const dep of graphNode.referencedAssets) enqueue(dep);
      continue;
    }

    const fullPath = path.join(assetsDir, current);
    if (!existsSync(fullPath)) continue;
    const source = readFileSync(fullPath, 'utf8');
    ASSET_REF_RE.lastIndex = 0;
    let match;
    while ((match = ASSET_REF_RE.exec(source)) !== null) {
      if (match[1]) enqueue(match[1]);
    }
  }

  return reached;
}

/**
 * Returns the chunk basenames emitted for a given `tool-*` package from the build graph.
 * @param {ReturnType<typeof extractDistGraphFromBundle> | null | undefined} graph
 * @param {string} pkgName
 * @returns {string[]}
 */
export function getToolEntryChunksFromGraph(graph, pkgName) {
  if (!graph?.chunks) return [];
  return sortStrings(
    Object.values(graph.chunks)
      .filter((node) => node.toolPackage === pkgName)
      .map((node) => node.fileName),
  );
}

/**
 * Returns shared lazy tool helper chunks (e.g. `ToolOfflineCue`, `offline-ui`) from the build graph.
 * @param {ReturnType<typeof extractDistGraphFromBundle> | null | undefined} graph
 * @returns {string[]}
 */
export function getSharedToolHelperChunksFromGraph(graph) {
  if (!graph?.chunks) return [];
  return sortStrings(
    Object.values(graph.chunks)
      .filter((node) => node.isHelperChunk)
      .map((node) => node.fileName),
  );
}
