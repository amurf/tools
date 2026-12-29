import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  HEAVY_ASSET_MAX_SINGLE_BYTES,
  HEAVY_ASSET_THRESHOLD_BYTES,
} from '../packages/core/src/index.ts';

export { HEAVY_ASSET_THRESHOLD_BYTES };
export const MAX_SINGLE_ASSET_RAW_BYTES = HEAVY_ASSET_MAX_SINGLE_BYTES;

export const BINARY_MODEL_ASSET_RE = /\.(?:wasm|onnx|traineddata|bin|ort|gz)$/i;
export const OFFLINE_CACHEABLE_ASSET_RE = /\.(?:m?js|css|wasm|woff2|onnx|traineddata|bin|ort|gz)$/i;

const JS_LIKE_ASSET_RE = /\.m?js$/i;
const ASSET_REF_RE =
  /["'`](?:\.\/|\/assets\/|assets\/)([A-Za-z0-9_.-]+\.(?:m?js|css|wasm|woff2|onnx|traineddata|bin|ort|gz))["'`]/g;
const HTML_ASSET_HREF_RE = /\b(?:src|href)=["'](\/assets\/[^"']+)["']/gi;

export function routeToHtmlFile(route) {
  return route === '/' ? 'index.html' : `${route.replace(/^\/+/, '')}.html`;
}

export function listFilesRecursive(dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...listFilesRecursive(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

function extractHtmlAssets(htmlPath) {
  if (!existsSync(htmlPath)) return [];
  const html = readFileSync(htmlPath, 'utf8');
  const assets = [];
  let match;
  HTML_ASSET_HREF_RE.lastIndex = 0;
  while ((match = HTML_ASSET_HREF_RE.exec(html)) !== null) {
    assets.push(match[1]);
  }
  return assets;
}

function collectShellEntryChunks(distDir) {
  const shellChunks = new Set();
  for (const page of ['index.html', 'about.html']) {
    for (const assetUrl of extractHtmlAssets(path.join(distDir, page))) {
      const base = path.basename(assetUrl);
      if (JS_LIKE_ASSET_RE.test(base)) {
        shellChunks.add(base);
      }
    }
  }
  return shellChunks;
}

function listDistCacheableAssets(distDir) {
  const assetsDir = path.join(distDir, 'assets');
  const assetSizes = new Map();
  if (!existsSync(assetsDir)) return assetSizes;
  for (const fileName of readdirSync(assetsDir).toSorted()) {
    if (!OFFLINE_CACHEABLE_ASSET_RE.test(fileName)) continue;
    const full = path.join(assetsDir, fileName);
    if (!statSync(full).isFile()) continue;
    assetSizes.set(fileName, statSync(full).size);
  }
  return assetSizes;
}

/**
 * Parses Vite's `__vite__mapDeps` table and `__vitePreload(() => import("./chunk.js"), __vite__mapDeps([...]))`
 * calls inside Shell JS chunks (e.g., `app-*.js`) so CSS/JS preload dependencies attached by Vite to
 * route/helper dynamic imports (such as `workbench-*.css` for `/lock` and `/video`) are preserved in
 * per-Tool offline manifests even though `app-*.js` itself is excluded from tool traversal.
 */
function extractVitePreloadDepsFromShell(assetsDir, shellEntryChunks, assetSizes) {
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

function collectToolGraphAssets(
  entryChunks,
  assetsDir,
  assetSizes,
  shellEntryChunks,
  vitePreloadDepsByChunk = new Map(),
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

  for (const chunk of entryChunks) {
    enqueue(chunk);
    for (const preloadDep of vitePreloadDepsByChunk.get(chunk) ?? []) {
      enqueue(preloadDep);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    if (!JS_LIKE_ASSET_RE.test(current)) continue;
    const fullPath = path.join(assetsDir, current);
    if (!existsSync(fullPath)) continue;
    const source = readFileSync(fullPath, 'utf8');
    ASSET_REF_RE.lastIndex = 0;
    let match;
    while ((match = ASSET_REF_RE.exec(source)) !== null) {
      enqueue(match[1]);
    }
  }

  return reached;
}

/**
 * Extracts a `route -> @suite/tool-*` package name mapping from `apps/web/src/routes.ts`.
 * Supports both `{ path: '/pdf', ... import('@suite/tool-pdf') }` and exhaustive
 * `Record<ToolId, ToolLoader>` maps (`pdf: () => import('@suite/tool-pdf')`).
 */
export function deriveToolPackageByRoute(routesSource, tools = []) {
  const routeToPackage = new Map();
  if (typeof routesSource !== 'string' || !routesSource) return routeToPackage;

  const routeEntryRegex =
    /path\s*:\s*['"]([^'"]+)['"][\s\S]*?import\(\s*['"]@suite\/(tool-[^'"]+)['"]\s*\)/g;
  let match;
  while ((match = routeEntryRegex.exec(routesSource)) !== null) {
    const routePath = match[1];
    const pkgName = match[2];
    if (routePath && pkgName) {
      routeToPackage.set(routePath, pkgName);
    }
  }

  const routeById = new Map(tools.map((tool) => [tool.id, tool.route]));
  const loaderMapEntryRegex =
    /(?:['"]([a-z0-9-]+)['"]|\b([a-z][a-z0-9_]*))\s*:\s*\(\)\s*=>\s*import\(\s*['"]@suite\/(tool-[^'"]+)['"]\s*\)/g;
  while ((match = loaderMapEntryRegex.exec(routesSource)) !== null) {
    const id = match[1] ?? match[2];
    const pkgName = match[3];
    if (!id || !pkgName) continue;
    const routePath = routeById.get(id) ?? `/${id}`;
    if (!routeToPackage.has(routePath)) {
      routeToPackage.set(routePath, pkgName);
    }
  }

  return routeToPackage;
}

/**
 * Longest-prefix-aware matcher preventing `tool-pdf-` from matching sibling packages
 * like `tool-pdf-compress-`, `tool-pdf-to-image-`, or `tool-pdf-to-md-`.
 */
export function matchesToolChunkForPackage(fileName, pkgName, allPkgNames) {
  const prefix = `${pkgName}-`;
  if (!fileName.startsWith(prefix)) return false;
  for (const otherPkg of allPkgNames) {
    if (otherPkg.length > pkgName.length && otherPkg.startsWith(prefix)) {
      if (fileName.startsWith(`${otherPkg}-`)) {
        return false;
      }
    }
  }
  return true;
}

function findEntryChunksForTool(distDir, tool, assetSizes, routeToPackage, allPkgNames) {
  const pkgName = routeToPackage?.get(tool.route);
  if (pkgName) {
    const fromRoutes = [...assetSizes.keys()].filter(
      (fileName) =>
        matchesToolChunkForPackage(fileName, pkgName, allPkgNames) &&
        JS_LIKE_ASSET_RE.test(fileName),
    );
    if (fromRoutes.length > 0) {
      return fromRoutes;
    }
  }

  const htmlPath = path.join(distDir, routeToHtmlFile(tool.route));
  const fromHtml = extractHtmlAssets(htmlPath)
    .map((url) => path.basename(url))
    .filter((fileName) => /^tool-.*\.m?js$/i.test(fileName) && assetSizes.has(fileName));

  if (fromHtml.length > 0) {
    return fromHtml;
  }

  const fallbackPkg = `tool-${tool.id}`;
  return [...assetSizes.keys()].filter(
    (fileName) =>
      matchesToolChunkForPackage(fileName, fallbackPkg, allPkgNames) &&
      JS_LIKE_ASSET_RE.test(fileName),
  );
}

function collectSharedToolHelperAssets(
  assetsDir,
  assetSizes,
  shellEntryChunks,
  vitePreloadDepsByChunk,
) {
  const helperEntries = [...assetSizes.keys()].filter(
    (fileName) =>
      /^(?:ToolOfflineCue|offline-ui)-.*\.m?js$/i.test(fileName) && !shellEntryChunks.has(fileName),
  );
  if (helperEntries.length === 0) return new Set();
  return collectToolGraphAssets(
    helperEntries,
    assetsDir,
    assetSizes,
    shellEntryChunks,
    vitePreloadDepsByChunk,
  );
}

function analyzeTools(distDir, tools, heavyAssetsManifest, routesSource = '') {
  const assetsDir = path.join(distDir, 'assets');
  const assetSizes = listDistCacheableAssets(distDir);
  const shellEntryChunks = collectShellEntryChunks(distDir);
  const vitePreloadDepsByChunk = extractVitePreloadDepsFromShell(
    assetsDir,
    shellEntryChunks,
    assetSizes,
  );
  const sharedToolHelperAssets = collectSharedToolHelperAssets(
    assetsDir,
    assetSizes,
    shellEntryChunks,
    vitePreloadDepsByChunk,
  );
  const routeToPackage = deriveToolPackageByRoute(routesSource, tools);
  const allPkgNames = new Set([
    ...routeToPackage.values(),
    ...tools.map((tool) => routeToPackage.get(tool.route) ?? `tool-${tool.id}`),
  ]);
  const manifestAssetsByTool = new Map();

  for (const entry of heavyAssetsManifest?.assets ?? []) {
    const list = manifestAssetsByTool.get(entry.toolId) ?? [];
    list.push(entry);
    manifestAssetsByTool.set(entry.toolId, list);
  }

  const toolReports = tools.map((tool) => {
    const entryChunks = findEntryChunksForTool(
      distDir,
      tool,
      assetSizes,
      routeToPackage,
      allPkgNames,
    );
    const reached = collectToolGraphAssets(
      entryChunks,
      assetsDir,
      assetSizes,
      shellEntryChunks,
      vitePreloadDepsByChunk,
    );

    for (const helperFile of sharedToolHelperAssets) {
      reached.add(helperFile);
    }

    for (const entry of manifestAssetsByTool.get(tool.id) ?? []) {
      if (assetSizes.has(entry.fileName)) {
        reached.add(entry.fileName);
      }
    }

    const binaryAssets = [...reached]
      .filter((fileName) => BINARY_MODEL_ASSET_RE.test(fileName))
      .toSorted((a, b) => a.localeCompare(b));

    let binaryBytes = 0;
    for (const fileName of binaryAssets) {
      binaryBytes += assetSizes.get(fileName) ?? 0;
    }

    return {
      tool,
      reached,
      binaryAssets,
      binaryBytes,
      isHeavy: binaryBytes > HEAVY_ASSET_THRESHOLD_BYTES,
    };
  });

  return { assetSizes, toolReports };
}

function collectSortedAssetIndexes(fileNames, indexByFileName, assetSizes) {
  const assetIndexes = [];
  let totalBytes = 0;
  for (const fileName of [...fileNames].toSorted((a, b) => a.localeCompare(b))) {
    const idx = indexByFileName.get(fileName);
    if (idx === undefined) continue;
    assetIndexes.push(idx);
    totalBytes += assetSizes.get(fileName) ?? 0;
  }
  return { assetIndexes, totalBytes };
}

function toIndexedToolEntry(report, indexByFileName, assetSizes) {
  const { assetIndexes, totalBytes } = collectSortedAssetIndexes(
    report.reached,
    indexByFileName,
    assetSizes,
  );
  return {
    toolId: report.tool.id,
    name: report.tool.name,
    route: report.tool.route,
    assetIndexes,
    binaryBytes: report.binaryBytes,
    totalBytes,
  };
}

/**
 * Builds the compact v3 deduplicated two-tier offline manifest.
 * All unique asset descriptors live once in top-level `assets`, while tiers and
 * individual tools reference them by integer index (`assetIndexes`).
 */
export function buildTwoTierOfflineManifest({
  distDir,
  tools,
  heavyAssetsManifest,
  routesSource = '',
}) {
  const { assetSizes, toolReports } = analyzeTools(
    distDir,
    tools,
    heavyAssetsManifest,
    routesSource,
  );

  const standardReports = toolReports.filter((report) => !report.isHeavy);
  const heavyReports = toolReports.filter((report) => report.isHeavy);

  const standardReferenced = new Set();
  for (const report of standardReports) {
    for (const fileName of report.reached) {
      standardReferenced.add(fileName);
    }
  }

  const heavyReferenced = new Set();
  for (const report of heavyReports) {
    for (const fileName of report.reached) {
      heavyReferenced.add(fileName);
    }
  }

  // Standard tier caches every cacheable asset EXCEPT assets exclusive to Heavy Asset Tools.
  const standardFileNames = new Set();
  for (const fileName of assetSizes.keys()) {
    const isHeavyExclusive = heavyReferenced.has(fileName) && !standardReferenced.has(fileName);
    if (!isHeavyExclusive) {
      standardFileNames.add(fileName);
    }
  }

  const allReferencedFileNames = new Set([
    ...standardFileNames,
    ...standardReferenced,
    ...heavyReferenced,
  ]);
  const sortedFileNames = [...allReferencedFileNames]
    .filter((fileName) => assetSizes.has(fileName))
    .toSorted((a, b) => a.localeCompare(b));

  const indexByFileName = new Map();
  const assets = sortedFileNames.map((fileName, idx) => {
    indexByFileName.set(fileName, idx);
    return {
      url: `/assets/${fileName}`,
      bytes: assetSizes.get(fileName) ?? 0,
    };
  });

  const { assetIndexes: standardAssetIndexes, totalBytes: standardTotalBytes } =
    collectSortedAssetIndexes(standardFileNames, indexByFileName, assetSizes);

  const standardTools = standardReports.map((report) =>
    toIndexedToolEntry(report, indexByFileName, assetSizes),
  );

  const heavy = heavyReports
    .toSorted((a, b) => a.tool.id.localeCompare(b.tool.id))
    .map((report) => toIndexedToolEntry(report, indexByFileName, assetSizes));

  return {
    version: 3,
    heavyThresholdBytes: HEAVY_ASSET_THRESHOLD_BYTES,
    assets,
    standard: {
      routes: standardReports.map((report) => report.tool.route),
      assetIndexes: standardAssetIndexes,
      totalBytes: standardTotalBytes,
      tools: standardTools,
    },
    heavy,
  };
}

export function checkSingleAssetCeiling(distDir, maxBytes = MAX_SINGLE_ASSET_RAW_BYTES) {
  const errors = [];
  for (const fullPath of listFilesRecursive(distDir)) {
    const size = statSync(fullPath).size;
    if (size > maxBytes) {
      const rel = path.relative(distDir, fullPath);
      const sizeMB = (size / (1024 * 1024)).toFixed(2);
      const maxMB = (maxBytes / (1024 * 1024)).toFixed(2);
      errors.push(`Asset ${rel} exceeds ${maxMB} MB raw single-asset ceiling (${sizeMB} MB).`);
    }
  }
  return errors;
}

function validateAssetEntryList(entries, expectedTotal, label, distDir, errors) {
  if (!Array.isArray(entries)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  let actualSum = 0;
  for (const entry of entries) {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      typeof entry.url !== 'string' ||
      !entry.url.startsWith('/assets/') ||
      !Number.isInteger(entry.bytes) ||
      entry.bytes < 0
    ) {
      errors.push(`${label} contains malformed asset entry.`);
      continue;
    }
    const localPath = path.join(distDir, entry.url.replace(/^\/+/, ''));
    if (!existsSync(localPath)) {
      errors.push(`${label} references missing file on disk: ${entry.url}`);
      continue;
    }
    const diskBytes = statSync(localPath).size;
    if (diskBytes !== entry.bytes) {
      errors.push(
        `${label} byte count mismatch for ${entry.url}: manifest=${entry.bytes}, disk=${diskBytes}`,
      );
    }
    actualSum += entry.bytes;
  }
  if (expectedTotal !== null && actualSum !== expectedTotal) {
    errors.push(`${label} totalBytes mismatch: manifest=${expectedTotal}, sum=${actualSum}`);
  }
}

function resolveAndValidateIndexes(indexes, assetPool, expectedTotal, label, errors) {
  if (!Array.isArray(indexes)) {
    errors.push(`${label} must be an array.`);
    return [];
  }
  const resolved = [];
  let actualSum = 0;
  for (const idx of indexes) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= assetPool.length) {
      errors.push(`${label} contains out-of-range asset index: ${String(idx)}.`);
      continue;
    }
    const entry = assetPool[idx];
    resolved.push(entry);
    actualSum += entry.bytes;
  }
  if (actualSum !== expectedTotal) {
    errors.push(`${label} totalBytes mismatch: manifest=${expectedTotal}, sum=${actualSum}`);
  }
  return resolved;
}

export function verifyTwoTierOfflineManifest({
  distDir,
  manifest,
  tools,
  heavyAssetsManifest,
  swPrecacheUrls = [],
  routesSource = '',
}) {
  const errors = [];
  if (typeof manifest !== 'object' || manifest === null) {
    return ['offline-assets.json must be a JSON object.'];
  }
  const isV3 = manifest.version === 3;
  if (manifest.version !== 2 && !isV3) {
    errors.push(`offline-assets.json must use schema version 3, got ${String(manifest.version)}.`);
  }
  if (manifest.heavyThresholdBytes !== HEAVY_ASSET_THRESHOLD_BYTES) {
    errors.push(
      `offline-assets.json heavyThresholdBytes must be ${HEAVY_ASSET_THRESHOLD_BYTES}, got ${String(manifest.heavyThresholdBytes)}.`,
    );
  }
  if (typeof manifest.standard !== 'object' || manifest.standard === null) {
    errors.push('offline-assets.json is missing "standard" tier.');
    return errors;
  }
  if (!Array.isArray(manifest.heavy)) {
    errors.push('offline-assets.json is missing "heavy" array.');
    return errors;
  }

  const assetPool = isV3 ? manifest.assets : [];
  if (isV3) {
    validateAssetEntryList(assetPool, null, 'offline-assets.json assets', distDir, errors);
  }

  let resolvedStandardAssets = [];
  if (isV3) {
    resolvedStandardAssets = resolveAndValidateIndexes(
      manifest.standard.assetIndexes,
      assetPool,
      manifest.standard.totalBytes,
      'offline-assets.json standard.assetIndexes',
      errors,
    );
  } else {
    resolvedStandardAssets = Array.isArray(manifest.standard.assets)
      ? manifest.standard.assets
      : [];
    validateAssetEntryList(
      manifest.standard.assets,
      manifest.standard.totalBytes,
      'offline-assets.json standard.assets',
      distDir,
      errors,
    );
  }

  const standardToolsById = new Map();
  if (!Array.isArray(manifest.standard.tools)) {
    errors.push('offline-assets.json standard.tools must be an array.');
  } else {
    for (const entry of manifest.standard.tools) {
      if (typeof entry !== 'object' || entry === null || typeof entry.toolId !== 'string') {
        errors.push('offline-assets.json standard.tools contains malformed entry.');
        continue;
      }
      standardToolsById.set(entry.toolId, entry);
      if (isV3) {
        resolveAndValidateIndexes(
          entry.assetIndexes,
          assetPool,
          entry.totalBytes,
          `offline-assets.json standard.tools[${entry.toolId}].assetIndexes`,
          errors,
        );
      } else {
        validateAssetEntryList(
          entry.assets,
          entry.totalBytes,
          `offline-assets.json standard.tools[${entry.toolId}].assets`,
          distDir,
          errors,
        );
      }
    }
  }

  const heavyByToolId = new Map();
  for (const entry of manifest.heavy) {
    if (typeof entry !== 'object' || entry === null || typeof entry.toolId !== 'string') {
      errors.push('offline-assets.json heavy contains malformed entry.');
      continue;
    }
    heavyByToolId.set(entry.toolId, entry);
    if (isV3) {
      resolveAndValidateIndexes(
        entry.assetIndexes,
        assetPool,
        entry.totalBytes,
        `offline-assets.json heavy[${entry.toolId}].assetIndexes`,
        errors,
      );
    } else {
      validateAssetEntryList(
        entry.assets,
        entry.totalBytes,
        `offline-assets.json heavy[${entry.toolId}].assets`,
        distDir,
        errors,
      );
    }
  }

  // Verify checked-in heavy-assets.manifest.json entries exist in dist/assets/
  for (const entry of heavyAssetsManifest?.assets ?? []) {
    const localPath = path.join(distDir, 'assets', entry.fileName);
    if (!existsSync(localPath)) {
      errors.push(`Heavy asset from manifest missing in dist/assets/: ${entry.fileName}`);
    } else {
      const diskBytes = statSync(localPath).size;
      if (diskBytes !== entry.bytes) {
        errors.push(
          `Heavy asset ${entry.fileName} size mismatch: manifest=${entry.bytes}, disk=${diskBytes}`,
        );
      }
    }
  }

  // Independently verify every Tool's Standard vs Heavy classification
  const { toolReports } = analyzeTools(distDir, tools, heavyAssetsManifest, routesSource);
  const standardRoutes = new Set(
    Array.isArray(manifest.standard.routes) ? manifest.standard.routes : [],
  );
  const standardAssetUrls = new Set(resolvedStandardAssets.map((a) => a.url));
  const standardBinaryFileNames = new Set();
  for (const report of toolReports) {
    if (!report.isHeavy) {
      for (const fileName of report.binaryAssets) {
        standardBinaryFileNames.add(fileName);
      }
    }
  }

  const heavyAssetUrls = new Set();
  for (const report of toolReports) {
    if (report.isHeavy) {
      const heavyEntry = heavyByToolId.get(report.tool.id);
      if (!heavyEntry) {
        errors.push(
          `Tool "${report.tool.id}" (${report.binaryBytes} B raw binary/model assets > 2 MB) must be classified in offline-assets.json heavy tier.`,
        );
      } else if (heavyEntry.binaryBytes !== report.binaryBytes) {
        errors.push(
          `Tool "${report.tool.id}" heavy binaryBytes mismatch: manifest=${heavyEntry.binaryBytes}, actual=${report.binaryBytes}.`,
        );
      }
      if (standardRoutes.has(report.tool.route)) {
        errors.push(
          `Heavy Asset Tool "${report.tool.id}" (${report.tool.route}) must not appear in offline-assets.json standard.routes.`,
        );
      }
      if (standardToolsById.has(report.tool.id)) {
        errors.push(
          `Heavy Asset Tool "${report.tool.id}" must not appear in offline-assets.json standard.tools.`,
        );
      }
      for (const fileName of report.binaryAssets) {
        const assetUrl = `/assets/${fileName}`;
        heavyAssetUrls.add(assetUrl);
        if (!standardBinaryFileNames.has(fileName) && standardAssetUrls.has(assetUrl)) {
          errors.push(
            `Heavy Asset ${assetUrl} from tool "${report.tool.id}" must not appear in offline-assets.json standard.assets.`,
          );
        }
      }
    } else {
      if (!standardRoutes.has(report.tool.route)) {
        errors.push(
          `Standard Tool "${report.tool.id}" (${report.tool.route}) is missing from offline-assets.json standard.routes.`,
        );
      }
      const standardToolEntry = standardToolsById.get(report.tool.id);
      if (!standardToolEntry) {
        errors.push(
          `Standard Tool "${report.tool.id}" (${report.tool.route}) is missing from offline-assets.json standard.tools.`,
        );
      } else if (standardToolEntry.binaryBytes !== report.binaryBytes) {
        errors.push(
          `Standard Tool "${report.tool.id}" binaryBytes mismatch: manifest=${standardToolEntry.binaryBytes}, actual=${report.binaryBytes}.`,
        );
      }
      if (heavyByToolId.has(report.tool.id)) {
        errors.push(
          `Standard Tool "${report.tool.id}" (${report.binaryBytes} B <= 2 MB) should not be classified in offline-assets.json heavy tier.`,
        );
      }
    }
  }

  // Verify Service Worker precache excludes all Heavy Assets and binary/model extensions
  for (const rawUrl of swPrecacheUrls) {
    const normalized = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
    if (BINARY_MODEL_ASSET_RE.test(normalized) || heavyAssetUrls.has(normalized)) {
      errors.push(`Service Worker precache must exclude Heavy/binary asset: ${rawUrl}`);
    }
  }

  return errors;
}
