import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip, gzipSync } from 'node:zlib';

const gzipAsync = promisify(gzip);
import { TOOLS_ROUTES, TOOLS } from '../packages/core/src/index.ts';
import {
  BINARY_MODEL_ASSET_RE,
  collectTransitiveStaticJsFiles,
  extractHtmlAssetUrls,
  readDistGraph,
} from './dist-graph.mjs';
import { readHeavyAssetsManifest } from './fetch-heavy-assets.mjs';
import {
  MAX_SINGLE_ASSET_RAW_BYTES,
  checkSingleAssetCeiling,
  listFilesRecursive,
  routeToHtmlFile,
  verifyTwoTierOfflineManifest,
} from './offline-manifest.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..');
const distDir = path.join(repoRoot, 'apps', 'web', 'dist');
const distGraphPath = path.join(repoRoot, 'apps', 'web', '.cache', 'dist-graph.json');

const MAX_FONT_BYTES = 35 * 1024; // 35 KB
const MAX_SHELL_CODE_GZ_BYTES = 50 * 1024; // 50 KB gz (all startup JS + CSS, ADR-0009)
const LOW_SHELL_HEADROOM_GZ_BYTES = 512; // warn when < 0.50 KB gz headroom remains
const MAX_SHELL_TOTAL_GZ_BYTES = 85 * 1024; // 85 KB gz (font + all startup JS + CSS)
const MAX_TOOL_CHUNK_GZ_BYTES = 200 * 1024; // 200 KB gz per Tool lazy JS graph
const MAX_PRECACHE_GZ_BYTES = 150 * 1024; // <= 150 KB gz lean Shell precache
export const MAX_PRECACHE_RAW_BYTES = 200 * 1024; // <= 200 KB raw sanity ceiling
export const LOW_PRECACHE_RAW_HEADROOM_BYTES = 5 * 1024; // warn when < 5 KB raw headroom remains
export const HEAVY_RUNTIME_LEDGER_THRESHOLD_BYTES = 200 * 1024; // > 200 KB raw lazy assets

const INDEX_ONLY_COPY_SENTINELS = [
  'permanently rasterize-redact',
  'losslessly strip photo metadata',
];

function formatKB(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

const gzipSizeCache = new Map();

function gzipCacheKey(filePath) {
  const st = statSync(filePath);
  return `${filePath}:${st.size}:${st.mtimeMs}`;
}

function gzipSize(filePath) {
  const key = gzipCacheKey(filePath);
  const cached = gzipSizeCache.get(key);
  if (cached !== undefined) return cached;
  const bytes = gzipSync(readFileSync(filePath), { level: 9 }).length;
  gzipSizeCache.set(key, bytes);
  return bytes;
}

async function prewarmGzipSizes(files) {
  const unique = [...new Set(files)].filter((file) => existsSync(file));
  await Promise.all(
    unique.map(async (file) => {
      const key = gzipCacheKey(file);
      if (gzipSizeCache.has(key)) return;
      const buf = await readFile(file);
      const compressed = await gzipAsync(buf, { level: 9 });
      gzipSizeCache.set(key, compressed.length);
    }),
  );
}

function extractCssFontPaths(css) {
  const fonts = new Set();
  const urlRegex = /url\(["']?(\/assets\/[^"')]+\.woff2)["']?\)/gi;
  let match;
  while ((match = urlRegex.exec(css)) !== null) {
    fonts.add(match[1]);
  }
  return fonts;
}

function findMatchingAssets(assetsDir, regex) {
  if (!existsSync(assetsDir)) return [];
  return readdirSync(assetsDir)
    .filter((file) => regex.test(file))
    .map((file) => path.join(assetsDir, file));
}

function classifyHeavyRuntimeKind(filename) {
  if (/\.m?js$/i.test(filename)) return 'JS';
  if (/\.wasm$/i.test(filename)) return 'WASM';
  if (/\.(?:onnx|traineddata|ort|bin|data|gz|json)$/i.test(filename)) return 'Model/Data';
  return 'Asset';
}

export function collectHeavyRuntimeLedger(
  assetsDir,
  { excludeNames = new Set(), thresholdBytes = HEAVY_RUNTIME_LEDGER_THRESHOLD_BYTES } = {},
) {
  if (!existsSync(assetsDir)) return [];
  const entries = [];
  for (const fullPath of listFilesRecursive(assetsDir)) {
    const relName = path.relative(assetsDir, fullPath).replace(/\\/g, '/');
    const baseName = path.basename(fullPath);
    if (excludeNames.has(relName) || excludeNames.has(baseName)) continue;
    const rawBytes = statSync(fullPath).size;
    if (rawBytes <= thresholdBytes) continue;
    entries.push({
      file: relName,
      kind: classifyHeavyRuntimeKind(baseName),
      rawBytes,
      gzBytes: gzipSize(fullPath),
    });
  }
  return entries.toSorted((a, b) => b.rawBytes - a.rawBytes || a.file.localeCompare(b.file));
}

export function formatHeavyRuntimeLedger(entries) {
  const header = `Heavy Runtime Ledger (> ${formatKB(HEAVY_RUNTIME_LEDGER_THRESHOLD_BYTES)} raw lazy assets in dist/assets/, tracked in docs/HEAVY_RUNTIMES.md):`;
  if (entries.length === 0) {
    return `${header}\n  (none)`;
  }

  const rows = entries.map((entry) => ({
    file: entry.file,
    kind: entry.kind,
    raw: formatKB(entry.rawBytes),
    gz: formatKB(entry.gzBytes),
  }));

  const fileW = Math.max('Asset'.length, ...rows.map((r) => r.file.length));
  const kindW = Math.max('Type'.length, ...rows.map((r) => r.kind.length));
  const rawW = Math.max('Raw'.length, ...rows.map((r) => r.raw.length));
  const gzW = Math.max('Gzip'.length, ...rows.map((r) => r.gz.length));

  const lines = [
    header,
    `  ${'Asset'.padEnd(fileW)}  ${'Type'.padEnd(kindW)}  ${'Raw'.padStart(rawW)}  ${'Gzip'.padStart(gzW)}`,
    `  ${'-'.repeat(fileW)}  ${'-'.repeat(kindW)}  ${'-'.repeat(rawW)}  ${'-'.repeat(gzW)}`,
  ];

  let totalRaw = 0;
  let totalGz = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const e = entries[i];
    totalRaw += e.rawBytes;
    totalGz += e.gzBytes;
    lines.push(
      `  ${r.file.padEnd(fileW)}  ${r.kind.padEnd(kindW)}  ${r.raw.padStart(rawW)}  ${r.gz.padStart(gzW)}`,
    );
  }
  lines.push(
    `  Total (${entries.length} asset${entries.length === 1 ? '' : 's'}): ${formatKB(totalRaw)} raw / ${formatKB(totalGz)} gz`,
  );
  return lines.join('\n');
}

function checkRequiredRoutes(errors) {
  const requiredPages = TOOLS_ROUTES.map(routeToHtmlFile);
  for (const page of requiredPages) {
    if (!existsSync(path.join(distDir, page))) {
      errors.push(`Missing pre-rendered static route file: ${page}`);
    }
  }
  return requiredPages;
}

function checkNoInlineScriptsOrStyles(errors) {
  const htmlFiles = listFilesRecursive(distDir).filter((file) => file.endsWith('.html'));
  for (const htmlFile of htmlFiles) {
    const rel = path.relative(distDir, htmlFile);
    const html = readFileSync(htmlFile, 'utf8');

    const scriptTags = html.match(/<script\b[^>]*>/gi) ?? [];
    for (const tag of scriptTags) {
      if (!/\bsrc\s*=/i.test(tag)) {
        errors.push(`Inline <script> detected in ${rel}: ${tag}`);
      }
    }

    if (/<style\b/i.test(html)) {
      errors.push(`Inline <style> detected in ${rel}`);
    }
  }
}

export function detectHeavyShellVueExports(appCode) {
  const heavyHits = [];
  if (appCode.includes('teleport start anchor')) heavyHits.push('Teleport');
  if (appCode.includes('Async component timed out')) heavyHits.push('defineAsyncComponent');
  if (appCode.includes('transition-group')) heavyHits.push('TransitionGroup');
  return heavyHits;
}

function formatChunkBreakdown(files) {
  return [...files]
    .map((file) => `${path.basename(file)}=${formatKB(gzipSize(file))}`)
    .toSorted()
    .join(', ');
}

export function formatPrecacheRawHeadroom(
  rawBytes,
  maxBytes = MAX_PRECACHE_RAW_BYTES,
  lowThreshold = LOW_PRECACHE_RAW_HEADROOM_BYTES,
) {
  const headroom = maxBytes - rawBytes;
  const sign = headroom >= 0 ? '+' : '';
  const warn = headroom >= 0 && headroom < lowThreshold ? ' [WARN: low precache raw headroom]' : '';
  return `${sign}${headroom} B headroom${warn}`;
}

function checkShellOnlyAssets(assetsDir, distGraph, errors) {
  const appJs = findMatchingAssets(assetsDir, /^(?:app|index)-.*\.js$/);
  const appCss = findMatchingAssets(assetsDir, /^(?:app|index)-.*\.css$/);
  const indexJs = findMatchingAssets(assetsDir, /^IndexPage-.*\.js$/);
  const indexCss = findMatchingAssets(assetsDir, /^IndexPage-.*\.css$/);
  const aboutJs = findMatchingAssets(assetsDir, /^AboutPage-.*\.js$/);
  const toolRouteJs = findMatchingAssets(assetsDir, /^toolRoute-.*\.js$/);

  if (appJs.length === 0 || appCss.length === 0) {
    errors.push('Missing client Shell app-*.js (or index-*.js) or CSS in dist/assets/.');
    return;
  }

  const routes = [
    {
      label: '/',
      files: [
        ...collectTransitiveStaticJsFiles([...appJs, ...indexJs], assetsDir, { graph: distGraph }),
        ...appCss,
        ...indexCss,
      ],
    },
    {
      label: '/about',
      files: [
        ...collectTransitiveStaticJsFiles([...appJs, ...aboutJs], assetsDir, { graph: distGraph }),
        ...appCss,
      ],
    },
    {
      label: '/<tool>',
      files: [
        ...collectTransitiveStaticJsFiles([...appJs, ...toolRouteJs], assetsDir, {
          graph: distGraph,
        }),
        ...appCss,
      ],
    },
  ];

  console.log('Client Shell JS+CSS size report (--shell-only, level-9 gzip):');
  for (const route of routes) {
    const totalGz = route.files.reduce((sum, file) => sum + gzipSize(file), 0);
    const headroom = MAX_SHELL_CODE_GZ_BYTES - totalGz;
    const headroomLabel = `${headroom >= 0 ? '+' : ''}${headroom} B headroom`;
    const warn =
      headroom >= 0 && headroom < LOW_SHELL_HEADROOM_GZ_BYTES ? ' [WARN: low headroom]' : '';
    console.log(
      `  ${route.label.padEnd(8)} ${formatKB(totalGz)} gz (<= ${formatKB(MAX_SHELL_CODE_GZ_BYTES)}, ${headroomLabel})${warn} [${formatChunkBreakdown(route.files)}]`,
    );
    if (totalGz > MAX_SHELL_CODE_GZ_BYTES) {
      const heavyHits = detectHeavyShellVueExports(readFileSync(appJs[0], 'utf8'));
      const runtimeHint =
        heavyHits.length > 0 ? ` | heavy Vue exports in app.js: ${heavyHits.join(', ')}` : '';
      errors.push(
        `${route.label}: Client Shell JS+CSS exceeds 50 KB gz budget: ${formatKB(totalGz)} > ${formatKB(MAX_SHELL_CODE_GZ_BYTES)} [${formatChunkBreakdown(route.files)}${runtimeHint}]`,
      );
    }
  }

  // Catch SSR HTML / Shell precache raw bloat early before running a full PWA build.
  const precacheFiles = [
    ...['index.html', 'about.html', 'favicon.svg']
      .map((name) => path.join(distDir, name))
      .filter((file) => existsSync(file)),
    ...findMatchingAssets(
      assetsDir,
      /^(?:app|IndexPage|AboutPage|DiagnosticsBanner|toolRoute|keyboard|geist).*\.(?:js|css|woff2)$/,
    ),
  ];
  const rawPrecache = precacheFiles.reduce((sum, file) => sum + statSync(file).size, 0);
  console.log(
    `  SW precache raw estimate (${precacheFiles.length} files): ${formatKB(rawPrecache)} (<= ${formatKB(MAX_PRECACHE_RAW_BYTES)}, ${formatPrecacheRawHeadroom(rawPrecache)})`,
  );
  if (rawPrecache > MAX_PRECACHE_RAW_BYTES) {
    errors.push(
      `Estimated Service Worker precache exceeds raw sanity limit: ${formatKB(rawPrecache)} > ${formatKB(MAX_PRECACHE_RAW_BYTES)}`,
    );
  }
}

export function deriveExpectedToolPackageByPageFromGraph(distGraph, tools = TOOLS) {
  const map = {};
  for (const tool of tools) {
    const htmlFile = routeToHtmlFile(tool.route);
    map[htmlFile] = distGraph.toolPackagesByRoute[tool.route] ?? tool.id;
  }
  return map;
}

function checkShellBudgets(requiredPages, assetsDir, distGraph, errors) {
  const routeChunkByPage = {
    'index.html': /^IndexPage-.*\.js$/,
    'about.html': /^AboutPage-.*\.js$/,
  };

  const shellOnlyPages = new Set(['index.html', 'about.html']);
  const expectedToolPackageByPage = deriveExpectedToolPackageByPageFromGraph(distGraph, TOOLS);
  const shellEntryChunkNames = new Set();
  const checkedAppChunks = new Set();

  const toolPkgByAsset = new Map();
  for (const [chunkName, info] of Object.entries(distGraph.chunks)) {
    if (!info.toolPackage) continue;
    toolPkgByAsset.set(chunkName, info.toolPackage);
    for (const cssName of info.importedCss) {
      toolPkgByAsset.set(cssName, info.toolPackage);
    }
  }

  console.log('Shell bundle budget report (/, /about, and empty Tool routes before heavy libs):');

  for (const page of requiredPages) {
    const full = path.join(distDir, page);
    if (!existsSync(full)) continue;

    const isShellOnlyPage = shellOnlyPages.has(page);
    const allowedPkg = expectedToolPackageByPage[page];
    const jsFiles = new Set();
    const cssFiles = new Set();
    const fontFiles = new Set();

    const routeChunkPattern = routeChunkByPage[page];
    if (routeChunkPattern) {
      for (const routeChunk of findMatchingAssets(assetsDir, routeChunkPattern)) {
        jsFiles.add(routeChunk);
      }
    }

    const html = readFileSync(full, 'utf8');
    for (const assetPath of new Set(extractHtmlAssetUrls(html))) {
      const localPath = path.join(distDir, assetPath.replace(/^\/+/, ''));
      if (!existsSync(localPath)) {
        errors.push(`Referenced asset missing on disk: ${assetPath}`);
        continue;
      }
      const baseName = path.basename(localPath);
      if (/^engine-.*\.(?:js|css)$/i.test(baseName)) {
        errors.push(`Page ${page} eagerly references lazy Engine chunk: ${assetPath}`);
      }
      const chunkToolPkg = toolPkgByAsset.get(baseName) ?? null;
      if (chunkToolPkg !== null || /^tool-.*\.(?:js|css)$/i.test(baseName)) {
        if (isShellOnlyPage) {
          errors.push(`Shell page ${page} eagerly references Tool chunk: ${assetPath}`);
        } else if (allowedPkg && chunkToolPkg !== allowedPkg) {
          errors.push(`Tool page ${page} references sibling Tool chunk: ${assetPath}`);
        }
      }
      if (assetPath.endsWith('.js')) {
        jsFiles.add(localPath);
        if (isShellOnlyPage) {
          shellEntryChunkNames.add(baseName);
        }
        if (/^app-.*\.js$/.test(baseName) && !checkedAppChunks.has(localPath)) {
          checkedAppChunks.add(localPath);
          const appCode = readFileSync(localPath, 'utf8');
          for (const sentinel of INDEX_ONLY_COPY_SENTINELS) {
            if (appCode.includes(sentinel)) {
              errors.push(
                `Shell chunk ${baseName} contains IndexPage-only copy metadata ("${sentinel.slice(0, 32)}…"). Keep index copy scoped to IndexPage.vue.`,
              );
            }
          }
        }
      } else if (assetPath.endsWith('.css')) {
        cssFiles.add(localPath);
        const css = readFileSync(localPath, 'utf8');
        for (const fontPath of extractCssFontPaths(css)) {
          const localFont = path.join(distDir, fontPath.replace(/^\/+/, ''));
          if (existsSync(localFont)) {
            fontFiles.add(localFont);
          } else {
            errors.push(`Referenced font missing on disk: ${fontPath}`);
          }
        }
      }
    }

    if (fontFiles.size !== 1) {
      errors.push(
        `Expected exactly 1 self-hosted variable WOFF2 font in ${page} Shell CSS, found ${fontFiles.size}`,
      );
    }

    let fontRawBytes = 0;
    for (const file of fontFiles) {
      fontRawBytes += statSync(file).size;
    }

    const allJsFiles = collectTransitiveStaticJsFiles(jsFiles, assetsDir, { graph: distGraph });
    if (isShellOnlyPage) {
      for (const file of allJsFiles) {
        shellEntryChunkNames.add(path.basename(file));
      }
    }

    let shellCodeGzBytes = 0;
    for (const file of [...allJsFiles, ...cssFiles]) {
      shellCodeGzBytes += gzipSize(file);
    }

    const shellTotalBytes = fontRawBytes + shellCodeGzBytes;
    const shellHeadroomBytes = MAX_SHELL_CODE_GZ_BYTES - shellCodeGzBytes;
    const headroomSign = shellHeadroomBytes >= 0 ? '+' : '';
    const headroomNote =
      shellHeadroomBytes >= 0 && shellHeadroomBytes < LOW_SHELL_HEADROOM_GZ_BYTES
        ? ` [WARN: only ${shellHeadroomBytes} B gz headroom]`
        : '';
    const showBreakdown =
      isShellOnlyPage || page === 'pdf.html' || shellCodeGzBytes > MAX_SHELL_CODE_GZ_BYTES;
    const breakdownText = showBreakdown
      ? ` [${formatChunkBreakdown([...allJsFiles, ...cssFiles])}]`
      : '';
    console.log(
      `  ${page}: font=${formatKB(fontRawBytes)} (<= ${formatKB(MAX_FONT_BYTES)}), JS+CSS=${formatKB(shellCodeGzBytes)} gz (<= ${formatKB(MAX_SHELL_CODE_GZ_BYTES)}, ${headroomSign}${shellHeadroomBytes} B), total=${formatKB(shellTotalBytes)} (<= ${formatKB(MAX_SHELL_TOTAL_GZ_BYTES)})${headroomNote}${breakdownText}`,
    );

    if (fontRawBytes > MAX_FONT_BYTES) {
      errors.push(
        `${page}: Self-hosted WOFF2 font exceeds 35 KB budget: ${formatKB(fontRawBytes)} > ${formatKB(MAX_FONT_BYTES)}`,
      );
    }
    if (shellCodeGzBytes > MAX_SHELL_CODE_GZ_BYTES) {
      const breakdown = formatChunkBreakdown([...allJsFiles, ...cssFiles]);
      const appFile = [...allJsFiles].find((file) => /^app-.*\.js$/.test(path.basename(file)));
      let runtimeHint = '';
      if (appFile) {
        const heavyHits = detectHeavyShellVueExports(readFileSync(appFile, 'utf8'));
        if (heavyHits.length > 0) {
          runtimeHint = ` | heavy Vue exports in app.js: ${heavyHits.join(', ')}`;
        }
      }
      errors.push(
        `${page}: Initial Shell JS+CSS exceeds 50 KB gz budget: ${formatKB(shellCodeGzBytes)} > ${formatKB(MAX_SHELL_CODE_GZ_BYTES)} [${breakdown}${runtimeHint}]`,
      );
    }
    if (shellTotalBytes > MAX_SHELL_TOTAL_GZ_BYTES) {
      errors.push(
        `${page}: Initial Shell total exceeds 85 KB gz budget: ${formatKB(shellTotalBytes)} > ${formatKB(MAX_SHELL_TOTAL_GZ_BYTES)}`,
      );
    }
  }

  return shellEntryChunkNames;
}

function checkToolChunkBudgets(assetsDir, entryChunkNames, distGraph, errors) {
  if (!existsSync(assetsDir)) return;
  const toolChunks = readdirSync(assetsDir)
    .filter((file) => /^tool-.*\.js$/i.test(file))
    .toSorted();

  for (const chunk of toolChunks) {
    const chunkPath = path.join(assetsDir, chunk);
    const graphFiles = collectTransitiveStaticJsFiles([chunkPath], assetsDir, {
      excludeNames: entryChunkNames,
      graph: distGraph,
    });
    let totalGz = 0;
    for (const file of graphFiles) {
      totalGz += gzipSize(file);
    }
    console.log(
      `  Lazy Tool ${chunk} (${graphFiles.size} chunk${graphFiles.size === 1 ? '' : 's'}): ${formatKB(totalGz)} gz (limit <= ${formatKB(MAX_TOOL_CHUNK_GZ_BYTES)})`,
    );
    if (totalGz > MAX_TOOL_CHUNK_GZ_BYTES) {
      errors.push(`Tool chunk graph ${chunk} exceeds 200 KB gz budget: ${formatKB(totalGz)}`);
    }
  }

  // Verify workbench.css emits responsive md: rules (guards against missing `@import 'tailwindcss/theme' reference;`)
  const workbenchCssFiles = findMatchingAssets(assetsDir, /^workbench-.*\.css$/);
  if (workbenchCssFiles.length === 0) {
    errors.push('Missing lazy workbench-*.css asset in dist/assets/.');
  } else {
    for (const cssFile of workbenchCssFiles) {
      const css = readFileSync(cssFile, 'utf8');
      if (!/@media\s*\((?:min-width:\s*48rem|width\s*>=\s*48rem)\)/.test(css)) {
        errors.push(
          `${path.basename(cssFile)} is missing md: responsive rules (check "@import 'tailwindcss/theme' reference;").`,
        );
      }
    }
  }
}

function checkServiceWorkerPrecache(errors) {
  const swPath = path.join(distDir, 'sw.js');
  if (!existsSync(swPath)) {
    errors.push('Missing generated Service Worker: dist/sw.js');
    return [];
  }

  const swCode = readFileSync(swPath, 'utf8');
  const urlMatches = [...swCode.matchAll(/url:\s*"([^"]+)"/g)].map((m) => m[1]);
  if (urlMatches.length === 0) {
    errors.push('Service Worker precache manifest appears empty.');
  }

  let precacheRawBytes = 0;
  let precacheGzBytes = 0;
  for (const url of urlMatches) {
    if (/(?:^|\/)(?:tool|engine)-.*\.(?:js|css)$/i.test(url) || BINARY_MODEL_ASSET_RE.test(url)) {
      errors.push(`Service Worker precaches lazy Tool/Engine/binary asset: ${url}`);
    }
    const local = path.join(distDir, url.replace(/^\/+/, ''));
    if (existsSync(local)) {
      precacheRawBytes += statSync(local).size;
      precacheGzBytes += gzipSize(local);
    }
  }

  console.log(
    `  SW precache (${urlMatches.length} files): ${formatKB(precacheGzBytes)} gz / ${formatKB(precacheRawBytes)} raw (limit <= ${formatKB(MAX_PRECACHE_GZ_BYTES)} gz, <= ${formatKB(MAX_PRECACHE_RAW_BYTES)} raw, ${formatPrecacheRawHeadroom(precacheRawBytes)})`,
  );
  if (precacheGzBytes > MAX_PRECACHE_GZ_BYTES) {
    errors.push(
      `Service Worker precache exceeds 150 KB gz lean Shell budget: ${formatKB(precacheGzBytes)} > ${formatKB(MAX_PRECACHE_GZ_BYTES)}`,
    );
  }
  if (precacheRawBytes > MAX_PRECACHE_RAW_BYTES) {
    errors.push(
      `Service Worker precache exceeds raw sanity limit: ${formatKB(precacheRawBytes)} > ${formatKB(MAX_PRECACHE_RAW_BYTES)}`,
    );
  }

  return urlMatches;
}

function checkHeavyAssetGates(swPrecacheUrls, distGraph, errors) {
  const ceilingErrors = checkSingleAssetCeiling(distDir, MAX_SINGLE_ASSET_RAW_BYTES);
  errors.push(...ceilingErrors);

  if (existsSync(path.join(distDir, 'dist-graph.json'))) {
    errors.push(
      'Non-deployed build graph dist-graph.json leaked into dist/. Keep it under apps/web/.cache/.',
    );
  }
  if (
    distGraph &&
    Object.values(distGraph.chunks).some((node) => node.imports.includes('server-renderer'))
  ) {
    errors.push(
      'apps/web/.cache/dist-graph.json captured an SSR bundle instead of the client bundle.',
    );
  }

  let largestAssetPath = '';
  let largestAssetBytes = 0;
  for (const file of listFilesRecursive(distDir)) {
    const size = statSync(file).size;
    if (size > largestAssetBytes) {
      largestAssetBytes = size;
      largestAssetPath = path.relative(distDir, file);
    }
  }
  console.log(
    `  Single-asset ceiling: largest=${largestAssetPath || 'none'} (${formatKB(largestAssetBytes)}, limit <= ${(MAX_SINGLE_ASSET_RAW_BYTES / (1024 * 1024)).toFixed(0)} MB raw)`,
  );

  const manifestPath = path.join(distDir, 'offline-assets.json');
  if (!existsSync(manifestPath)) {
    errors.push('Missing generated two-tier manifest: dist/offline-assets.json');
    return;
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const heavyAssetsManifest = readHeavyAssetsManifest();
  const manifestErrors = verifyTwoTierOfflineManifest({
    distDir,
    manifest,
    tools: TOOLS,
    heavyAssetsManifest,
    swPrecacheUrls,
    distGraph,
  });
  errors.push(...manifestErrors);

  if (manifestErrors.length === 0) {
    const standardCount = manifest.standard.routes.length;
    const heavyCount = manifest.heavy.length;
    console.log(
      `  Offline manifest (v${manifest.version}): standard=${standardCount} tool${standardCount === 1 ? '' : 's'} (${formatKB(manifest.standard.totalBytes)}), heavy=${heavyCount} tool${heavyCount === 1 ? '' : 's'}`,
    );
  }
}

async function main() {
  if (!existsSync(distDir)) {
    console.error(`Build output missing at ${distDir}. Run "pnpm build" first.`);
    process.exit(1);
  }

  const errors = [];
  const assetsDir = path.join(distDir, 'assets');
  const distGraph = readDistGraph(distGraphPath);
  if (!distGraph) {
    console.error(
      `Missing or invalid Rolldown build graph at ${path.relative(repoRoot, distGraphPath)}. Run "pnpm build" first.`,
    );
    process.exit(1);
  }

  if (process.argv.includes('--shell-only')) {
    checkShellOnlyAssets(assetsDir, distGraph, errors);
    if (errors.length > 0) {
      console.error('\nClient Shell size gate FAILED:');
      for (const err of errors) {
        console.error(`  - ${err}`);
      }
      process.exit(1);
    }
    console.log('\nClient Shell size gate PASSED.');
    return;
  }

  if (existsSync(assetsDir)) {
    await prewarmGzipSizes(listFilesRecursive(assetsDir));
  }

  const requiredPages = checkRequiredRoutes(errors);
  checkNoInlineScriptsOrStyles(errors);
  const entryChunkNames = checkShellBudgets(requiredPages, assetsDir, distGraph, errors);
  checkToolChunkBudgets(assetsDir, entryChunkNames, distGraph, errors);
  const swPrecacheUrls = checkServiceWorkerPrecache(errors);
  checkHeavyAssetGates(swPrecacheUrls, distGraph, errors);

  const ledgerEntries = collectHeavyRuntimeLedger(assetsDir, { excludeNames: entryChunkNames });
  console.log(`\n${formatHeavyRuntimeLedger(ledgerEntries)}`);

  if (errors.length > 0) {
    console.error('\nBundle & static HTML gate FAILED:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log('\nBundle & static HTML gate PASSED.');
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  await main();
}
