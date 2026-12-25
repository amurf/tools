import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { SUITE_ROUTES, SUITE_TOOLS } from '../packages/core/src/index.ts';
import { readHeavyAssetsManifest } from './fetch-heavy-assets.mjs';
import {
  BINARY_MODEL_ASSET_RE,
  MAX_SINGLE_ASSET_RAW_BYTES,
  checkSingleAssetCeiling,
  listFilesRecursive,
  routeToHtmlFile,
  verifyTwoTierOfflineManifest,
} from './offline-manifest.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..');
const distDir = path.join(repoRoot, 'apps', 'web', 'dist');
const routesFilePath = path.join(repoRoot, 'apps', 'web', 'src', 'routes.ts');

const MAX_FONT_BYTES = 35 * 1024; // 35 KB
const MAX_SHELL_CODE_GZ_BYTES = 45 * 1024; // 45 KB gz (all startup JS + CSS)
const LOW_SHELL_HEADROOM_GZ_BYTES = 512; // warn when < 0.50 KB gz headroom remains
const MAX_SHELL_TOTAL_GZ_BYTES = 80 * 1024; // 80 KB gz (font + all startup JS + CSS)
const MAX_TOOL_CHUNK_GZ_BYTES = 200 * 1024; // 200 KB gz per Tool lazy JS graph
const MAX_PRECACHE_GZ_BYTES = 150 * 1024; // <= 150 KB gz lean Shell precache
const MAX_PRECACHE_RAW_BYTES = 200 * 1024; // <= 200 KB raw sanity ceiling
export const HEAVY_RUNTIME_LEDGER_THRESHOLD_BYTES = 200 * 1024; // > 200 KB raw lazy assets

const INDEX_ONLY_COPY_SENTINELS = [
  'permanently rasterize-redact PDFs',
  'losslessly strip photo metadata',
  'M4.5 2.5h5l3 3v8a1 1 0 01-1 1h-7a1 1 0 01-1-1v-10a1 1 0 011-1zM9.5 2.5v3h3',
];

function formatKB(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

function gzipSize(filePath) {
  return gzipSync(readFileSync(filePath), { level: 9 }).length;
}

function extractHtmlAssetPaths(html) {
  const assets = new Set();
  const attrRegex = /\b(?:src|href)=["'](\/assets\/[^"']+)["']/gi;
  let match;
  while ((match = attrRegex.exec(html)) !== null) {
    assets.add(match[1]);
  }
  return assets;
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

function collectTransitiveLazyJsImports(entryFilePath, assetsDir, entryChunkNames) {
  const visited = new Set([entryFilePath]);
  const queue = [entryFilePath];

  while (queue.length > 0) {
    const current = queue.shift();
    const code = readFileSync(current, 'utf8');
    // Match static ES imports of sibling chunks inside assets/: `from"./Foo-abc.js"` or `import"./Foo-abc.js"`
    const importRegex = /(?:from|import)\s*["']\.\/([^"']+\.js)["']/g;
    let match;
    while ((match = importRegex.exec(code)) !== null) {
      const targetName = match[1];
      if (entryChunkNames.has(targetName)) continue;
      const targetPath = path.join(assetsDir, targetName);
      if (existsSync(targetPath) && !visited.has(targetPath)) {
        visited.add(targetPath);
        queue.push(targetPath);
      }
    }
  }

  return visited;
}

export function deriveExpectedToolPrefixByPage(routesSource, tools = SUITE_TOOLS) {
  const routeToPackage = new Map();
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

  const map = {};
  for (const tool of tools) {
    const htmlFile = routeToHtmlFile(tool.route);
    const pkgName = routeToPackage.get(tool.route) ?? `tool-${tool.id}`;
    map[htmlFile] = `${pkgName}-`;
  }
  return map;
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
  const requiredPages = SUITE_ROUTES.map(routeToHtmlFile);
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

function checkShellBudgets(requiredPages, assetsDir, errors) {
  const startupPwaChunks = [
    ...findMatchingAssets(assetsDir, /^virtual_pwa-register-.*\.js$/),
    ...findMatchingAssets(assetsDir, /^workbox-window.*\.js$/),
  ];

  const routeChunkByPage = {
    'index.html': /^IndexPage-.*\.js$/,
    'about.html': /^AboutPage-.*\.js$/,
  };

  const shellOnlyPages = new Set(['index.html', 'about.html']);
  const routesSource = existsSync(routesFilePath) ? readFileSync(routesFilePath, 'utf8') : '';
  const expectedToolPrefixByPage = deriveExpectedToolPrefixByPage(routesSource, SUITE_TOOLS);
  const shellEntryChunkNames = new Set();
  const checkedAppChunks = new Set();

  console.log('Shell bundle budget report (/, /about, and empty Tool routes before heavy libs):');

  for (const page of requiredPages) {
    const full = path.join(distDir, page);
    if (!existsSync(full)) continue;

    const isShellOnlyPage = shellOnlyPages.has(page);
    const allowedToolPrefix = expectedToolPrefixByPage[page];
    const jsFiles = new Set(startupPwaChunks);
    const cssFiles = new Set();
    const fontFiles = new Set();

    const routeChunkPattern = routeChunkByPage[page];
    if (routeChunkPattern) {
      for (const routeChunk of findMatchingAssets(assetsDir, routeChunkPattern)) {
        jsFiles.add(routeChunk);
      }
    }

    const html = readFileSync(full, 'utf8');
    for (const assetPath of extractHtmlAssetPaths(html)) {
      const localPath = path.join(distDir, assetPath.replace(/^\/+/, ''));
      if (!existsSync(localPath)) {
        errors.push(`Referenced asset missing on disk: ${assetPath}`);
        continue;
      }
      const baseName = path.basename(localPath);
      if (/^engine-.*\.(?:js|css)$/i.test(baseName)) {
        errors.push(`Page ${page} eagerly references lazy Engine chunk: ${assetPath}`);
      }
      if (/^tool-.*\.(?:js|css)$/i.test(baseName)) {
        if (isShellOnlyPage) {
          errors.push(`Shell page ${page} eagerly references Tool chunk: ${assetPath}`);
        } else if (allowedToolPrefix && !baseName.startsWith(allowedToolPrefix)) {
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
                `Shell chunk ${baseName} contains IndexPage-only copy/icon metadata ("${sentinel.slice(0, 32)}…"). Keep index copy scoped to IndexPage.vue.`,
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

    let shellCodeGzBytes = 0;
    for (const file of [...jsFiles, ...cssFiles]) {
      shellCodeGzBytes += gzipSize(file);
    }

    const shellTotalBytes = fontRawBytes + shellCodeGzBytes;
    const shellHeadroomBytes = MAX_SHELL_CODE_GZ_BYTES - shellCodeGzBytes;
    const headroomNote =
      shellHeadroomBytes >= 0 && shellHeadroomBytes < LOW_SHELL_HEADROOM_GZ_BYTES
        ? ` [WARN: only ${shellHeadroomBytes} B gz headroom]`
        : '';
    console.log(
      `  ${page}: font=${formatKB(fontRawBytes)} (<= ${formatKB(MAX_FONT_BYTES)}), JS+CSS=${formatKB(shellCodeGzBytes)} gz (<= ${formatKB(MAX_SHELL_CODE_GZ_BYTES)}), total=${formatKB(shellTotalBytes)} (<= ${formatKB(MAX_SHELL_TOTAL_GZ_BYTES)})${headroomNote}`,
    );

    if (fontRawBytes > MAX_FONT_BYTES) {
      errors.push(
        `${page}: Self-hosted WOFF2 font exceeds 35 KB budget: ${formatKB(fontRawBytes)} > ${formatKB(MAX_FONT_BYTES)}`,
      );
    }
    if (shellCodeGzBytes > MAX_SHELL_CODE_GZ_BYTES) {
      const breakdown = [...jsFiles, ...cssFiles]
        .map((file) => `${path.basename(file)}=${formatKB(gzipSize(file))}`)
        .toSorted()
        .join(', ');
      const appFile = [...jsFiles].find((file) => /^app-.*\.js$/.test(path.basename(file)));
      let runtimeHint = '';
      if (appFile) {
        const appCode = readFileSync(appFile, 'utf8');
        const heavyHits = [];
        if (appCode.includes('teleport start anchor')) heavyHits.push('Teleport');
        if (appCode.includes('Async component timed out')) heavyHits.push('defineAsyncComponent');
        if (appCode.includes('__v_raw') && appCode.includes('findLastIndex')) {
          heavyHits.push('reactive(collectionHandlers)');
        }
        if (/\bcreateSlots\b/.test(appCode) || appCode.includes('s.name')) {
          heavyHits.push('createSlots');
        }
        if (heavyHits.length > 0) {
          runtimeHint = ` | heavy Vue exports in app.js: ${heavyHits.join(', ')}`;
        }
      }
      errors.push(
        `${page}: Initial Shell JS+CSS exceeds 45 KB gz budget: ${formatKB(shellCodeGzBytes)} > ${formatKB(MAX_SHELL_CODE_GZ_BYTES)} [${breakdown}${runtimeHint}]`,
      );
    }
    if (shellTotalBytes > MAX_SHELL_TOTAL_GZ_BYTES) {
      errors.push(
        `${page}: Initial Shell total exceeds 80 KB gz budget: ${formatKB(shellTotalBytes)} > ${formatKB(MAX_SHELL_TOTAL_GZ_BYTES)}`,
      );
    }
  }

  return shellEntryChunkNames;
}

function checkToolChunkBudgets(assetsDir, entryChunkNames, errors) {
  if (!existsSync(assetsDir)) return;
  const toolChunks = readdirSync(assetsDir)
    .filter((file) => /^tool-.*\.js$/i.test(file))
    .toSorted();

  for (const chunk of toolChunks) {
    const chunkPath = path.join(assetsDir, chunk);
    const graphFiles = collectTransitiveLazyJsImports(chunkPath, assetsDir, entryChunkNames);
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
    `  SW precache (${urlMatches.length} files): ${formatKB(precacheGzBytes)} gz / ${formatKB(precacheRawBytes)} raw (limit <= ${formatKB(MAX_PRECACHE_GZ_BYTES)} gz)`,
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

function checkHeavyAssetGates(swPrecacheUrls, errors) {
  const ceilingErrors = checkSingleAssetCeiling(distDir, MAX_SINGLE_ASSET_RAW_BYTES);
  errors.push(...ceilingErrors);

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
    tools: SUITE_TOOLS,
    heavyAssetsManifest,
    swPrecacheUrls,
  });
  errors.push(...manifestErrors);

  if (manifestErrors.length === 0) {
    const standardCount = manifest.standard.routes.length;
    const heavyCount = manifest.heavy.length;
    console.log(
      `  Offline manifest (v2): standard=${standardCount} tool${standardCount === 1 ? '' : 's'} (${formatKB(manifest.standard.totalBytes)}), heavy=${heavyCount} tool${heavyCount === 1 ? '' : 's'}`,
    );
  }
}

function main() {
  if (!existsSync(distDir)) {
    console.error(`Build output missing at ${distDir}. Run "pnpm build" first.`);
    process.exit(1);
  }

  const errors = [];
  const assetsDir = path.join(distDir, 'assets');

  const requiredPages = checkRequiredRoutes(errors);
  checkNoInlineScriptsOrStyles(errors);
  const entryChunkNames = checkShellBudgets(requiredPages, assetsDir, errors);
  checkToolChunkBudgets(assetsDir, entryChunkNames, errors);
  const swPrecacheUrls = checkServiceWorkerPrecache(errors);
  checkHeavyAssetGates(swPrecacheUrls, errors);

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
  main();
}
