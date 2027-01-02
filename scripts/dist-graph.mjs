import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const DIST_GRAPH_VERSION = 1;
export const BINARY_MODEL_ASSET_RE = /\.(?:wasm|onnx|traineddata|bin|ort|gz)$/i;
export const OFFLINE_CACHEABLE_ASSET_RE = /\.(?:m?js|css|wasm|woff2|onnx|traineddata|bin|ort|gz)$/i;
export const JS_LIKE_ASSET_RE = /\.m?js$/i;

const HTML_ASSET_HREF_RE = /\b(?:src|href)=["'](\/assets\/[^"']+)["']/gi;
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

function assertValidDistGraph(graph) {
  if (!isRecord(graph) || graph.version !== DIST_GRAPH_VERSION || !isRecord(graph.chunks)) {
    throw new Error('A valid Rolldown dist-graph.json (v1) is required.');
  }
}

export function extractHtmlAssetUrls(html) {
  const assets = [];
  let match;
  HTML_ASSET_HREF_RE.lastIndex = 0;
  while ((match = HTML_ASSET_HREF_RE.exec(html)) !== null) {
    if (match[1]) assets.push(match[1]);
  }
  return assets;
}

export function extractHtmlFileAssetUrls(htmlPath) {
  if (!existsSync(htmlPath)) return [];
  return extractHtmlAssetUrls(readFileSync(htmlPath, 'utf8'));
}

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

export function extractDistGraphFromBundle(bundle, options = {}) {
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

    const toolMatch = facade.match(/\/packages\/tools\/([^/]+)\//);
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

export function writeDistGraph(graphPath, graph) {
  mkdirSync(path.dirname(graphPath), { recursive: true });
  writeFileSync(graphPath, JSON.stringify(graph, null, 2));
}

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

export function collectTransitiveStaticJsFiles(
  entryFilePaths,
  assetsDir,
  { excludeNames = new Set(), graph },
) {
  assertValidDistGraph(graph);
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
    const graphNode = graph.chunks[path.basename(current)];
    if (!graphNode) continue;

    for (const targetName of graphNode.imports) {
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

export function collectReachableToolAssets(entryChunks, { assetSizes, shellEntryChunks, graph }) {
  assertValidDistGraph(graph);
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

  for (const chunk of entryChunks) {
    enqueue(chunk);
  }

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || !JS_LIKE_ASSET_RE.test(current)) continue;

    const graphNode = graph.chunks[current];
    if (!graphNode) continue;
    for (const dep of graphNode.imports) enqueue(dep);
    for (const dep of graphNode.dynamicImports) enqueue(dep);
    for (const dep of graphNode.importedCss) enqueue(dep);
    for (const dep of graphNode.importedAssets) enqueue(dep);
    for (const dep of graphNode.referencedAssets) enqueue(dep);
  }

  return reached;
}

export function getToolEntryChunksFromGraph(graph, pkgName) {
  assertValidDistGraph(graph);
  return sortStrings(
    Object.values(graph.chunks)
      .filter((node) => node.toolPackage === pkgName)
      .map((node) => node.fileName),
  );
}

export function getSharedToolHelperChunksFromGraph(graph) {
  assertValidDistGraph(graph);
  return sortStrings(
    Object.values(graph.chunks)
      .filter((node) => node.isHelperChunk)
      .map((node) => node.fileName),
  );
}
