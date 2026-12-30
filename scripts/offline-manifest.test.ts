import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { extractDistGraphFromBundle } from './dist-graph.mjs';
import {
  HEAVY_ASSET_THRESHOLD_BYTES,
  MAX_SINGLE_ASSET_RAW_BYTES,
  buildTwoTierOfflineManifest,
  checkSingleAssetCeiling,
  verifyTwoTierOfflineManifest,
} from './offline-manifest.mjs';

const tempDirs: string[] = [];

function createSyntheticDist(): string {
  const distDir = mkdtempSync(path.join(tmpdir(), 'suite-offline-manifest-'));
  tempDirs.push(distDir);
  mkdirSync(path.join(distDir, 'assets'), { recursive: true });
  return distDir;
}

function writeAsset(distDir: string, fileName: string, content: string | Uint8Array): number {
  const target = path.join(distDir, 'assets', fileName);
  writeFileSync(target, content);
  return typeof content === 'string' ? Buffer.byteLength(content) : content.byteLength;
}

function writeHtml(distDir: string, fileName: string, assetHrefs: readonly string[]): void {
  const links = assetHrefs
    .map((href) =>
      href.endsWith('.css')
        ? `<link rel="stylesheet" href="${href}">`
        : `<link rel="modulepreload" href="${href}">`,
    )
    .join('');
  writeFileSync(path.join(distDir, fileName), `<!doctype html><html><head>${links}</head></html>`);
}

function resolveUrls(
  manifest: ReturnType<typeof buildTwoTierOfflineManifest>,
  indexes: readonly number[],
): string[] {
  return indexes.map((idx) => manifest.assets[idx]?.url ?? '');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('two-tier offline-assets.json classification & budget gates', () => {
  it('classifies Standard Tools (<= 2 MB raw binary/model) separately from Heavy Asset Tools (> 2 MB raw) in deduplicated v3 format', () => {
    const distDir = createSyntheticDist();

    // Shared Shell assets
    writeAsset(distDir, 'app-AAA.js', 'export const shell = 1;');
    writeAsset(distDir, 'app-AAA.css', 'body{}');
    writeAsset(distDir, 'workbench-BBB.css', '.w{}');
    writeHtml(distDir, 'index.html', ['/assets/app-AAA.js', '/assets/app-AAA.css']);
    writeHtml(distDir, 'about.html', ['/assets/app-AAA.js', '/assets/app-AAA.css']);

    // Standard Tool: /compress with 600 KB WASM (<= 2 MB raw)
    const mozjpegBytes = writeAsset(distDir, 'mozjpeg-111.wasm', new Uint8Array(600 * 1024));
    writeAsset(distDir, 'compress.worker-111.js', 'const w = "/assets/mozjpeg-111.wasm";');
    writeAsset(
      distDir,
      'tool-image-compress-111.js',
      'import "./app-AAA.js"; const worker = "/assets/compress.worker-111.js"; const css = "assets/workbench-BBB.css";',
    );
    writeHtml(distDir, 'compress.html', [
      '/assets/app-AAA.js',
      '/assets/tool-image-compress-111.js',
    ]);

    // Heavy Asset Tool: /bg with 1.5 MB WASM + 1.2 MB ONNX = 2.7 MB raw (> 2 MB threshold)
    const ortWasmBytes = writeAsset(distDir, 'ort-wasm-simd-222.wasm', new Uint8Array(1500 * 1024));
    const onnxBytes = writeAsset(distDir, 'u2netp-int8.onnx', new Uint8Array(1200 * 1024));
    writeAsset(distDir, 'bg.worker-222.js', 'const u = "/assets/ort-wasm-simd-222.wasm";');
    writeAsset(
      distDir,
      'tool-bg-222.js',
      'import "./app-AAA.js"; const w = "/assets/bg.worker-222.js"; const m = "/assets/u2netp-int8.onnx"; const css = "assets/workbench-BBB.css";',
    );
    writeHtml(distDir, 'bg.html', ['/assets/app-AAA.js', '/assets/tool-bg-222.js']);

    const tools = [
      { id: 'compress', route: '/compress', name: 'Image Compress & Convert' },
      { id: 'bg', route: '/bg', name: 'Background Remover' },
    ] as const;

    const heavyAssetsManifest = {
      version: 1 as const,
      assets: [
        {
          id: 'bg-u2netp-int8',
          toolId: 'bg',
          label: 'u2netp int8',
          fileName: 'u2netp-int8.onnx',
          url: 'https://example.com/u2netp-int8.onnx',
          sha256: 'a'.repeat(64),
          bytes: onnxBytes,
          license: 'Apache-2.0',
        },
      ],
    };

    const manifest = buildTwoTierOfflineManifest({ distDir, tools, heavyAssetsManifest });

    expect(manifest.version).toBe(3);
    expect(manifest.heavyThresholdBytes).toBe(HEAVY_ASSET_THRESHOLD_BYTES);
    expect(manifest.standard.routes).toEqual(['/compress']);
    const standardUrls = resolveUrls(manifest, manifest.standard.assetIndexes);
    expect(standardUrls).toContain('/assets/mozjpeg-111.wasm');
    expect(standardUrls).not.toContain('/assets/ort-wasm-simd-222.wasm');
    expect(standardUrls).not.toContain('/assets/u2netp-int8.onnx');
    expect(standardUrls).not.toContain('/assets/tool-bg-222.js');
    expect(manifest.standard.tools).toHaveLength(1);
    const compressEntry = manifest.standard.tools[0];
    expect(compressEntry.toolId).toBe('compress');
    expect(compressEntry.route).toBe('/compress');
    expect(compressEntry.binaryBytes).toBe(mozjpegBytes);
    expect(resolveUrls(manifest, compressEntry.assetIndexes)).toEqual(
      expect.arrayContaining([
        '/assets/mozjpeg-111.wasm',
        '/assets/compress.worker-111.js',
        '/assets/tool-image-compress-111.js',
        '/assets/workbench-BBB.css',
      ]),
    );

    expect(manifest.heavy).toHaveLength(1);
    const bgEntry = manifest.heavy[0];
    expect(bgEntry.toolId).toBe('bg');
    expect(bgEntry.route).toBe('/bg');
    expect(bgEntry.binaryBytes).toBe(ortWasmBytes + onnxBytes);
    expect(resolveUrls(manifest, bgEntry.assetIndexes)).toEqual(
      expect.arrayContaining([
        '/assets/ort-wasm-simd-222.wasm',
        '/assets/u2netp-int8.onnx',
        '/assets/bg.worker-222.js',
        '/assets/tool-bg-222.js',
      ]),
    );

    // Verification gate passes on valid manifest & clean SW precache
    const errors = verifyTwoTierOfflineManifest({
      distDir,
      manifest,
      tools,
      heavyAssetsManifest,
      swPrecacheUrls: ['index.html', 'about.html', 'assets/app-AAA.js', 'assets/app-AAA.css'],
    });
    expect(errors).toEqual([]);
  });

  it('prevents tool-pdf prefix collisions with sibling tool-pdf-* packages and includes Vite CSS preloads from app.js', () => {
    const distDir = createSyntheticDist();

    writeAsset(distDir, 'workbench-CSS1.css', '.w{}');
    writeAsset(distDir, 'qpdf-111.wasm', new Uint8Array(1_300_000));
    writeAsset(distDir, 'tool-pdf-AAA11111.js', 'export const pdf = 1;');
    writeAsset(
      distDir,
      'tool-pdf-compress-BBB22222.js',
      'const q = "/assets/qpdf-111.wasm"; export const c = q;',
    );
    writeAsset(distDir, 'tool-secret-locker-CCC33333.js', 'export const lock = 1;');
    // Simulate Vite __vite__mapDeps in app-*.js attaching workbench-*.css to dynamic tool imports
    writeAsset(
      distDir,
      'app-AAA.js',
      `const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/tool-pdf-AAA11111.js","assets/workbench-CSS1.css","assets/tool-pdf-compress-BBB22222.js","assets/tool-secret-locker-CCC33333.js"])))=>i.map(i=>d[i]);
       const a=()=>p(()=>import("./tool-pdf-AAA11111.js"),__vite__mapDeps([0,1]));
       const b=()=>p(()=>import("./tool-pdf-compress-BBB22222.js"),__vite__mapDeps([2,1]));
       const c=()=>p(()=>import("./tool-secret-locker-CCC33333.js"),__vite__mapDeps([3,1]));`,
    );
    writeHtml(distDir, 'index.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'about.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'pdf.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'pdf-compress.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'lock.html', ['/assets/app-AAA.js']);

    const routesSource = `
      const TOOL_LOADERS = {
        pdf: () => import('@suite/tool-pdf'),
        'pdf-compress': () => import('@suite/tool-pdf-compress'),
        lock: () => import('@suite/tool-secret-locker'),
      };
    `;
    const tools = [
      { id: 'pdf', route: '/pdf', name: 'PDF Organizer & Redactor' },
      { id: 'pdf-compress', route: '/pdf-compress', name: 'PDF Size Compressor' },
      { id: 'lock', route: '/lock', name: 'Secret Locker' },
    ] as const;

    const manifest = buildTwoTierOfflineManifest({ distDir, tools, routesSource });
    const pdfEntry = manifest.standard.tools.find((t) => t.toolId === 'pdf');
    const compressEntry = manifest.standard.tools.find((t) => t.toolId === 'pdf-compress');
    const lockEntry = manifest.standard.tools.find((t) => t.toolId === 'lock');

    expect(pdfEntry).toBeDefined();
    expect(compressEntry).toBeDefined();
    expect(lockEntry).toBeDefined();
    if (!pdfEntry || !compressEntry || !lockEntry) return;

    // /pdf must NOT absorb sibling tool-pdf-compress or qpdf.wasm
    expect(pdfEntry.binaryBytes).toBe(0);
    const pdfUrls = resolveUrls(manifest, pdfEntry.assetIndexes);
    expect(pdfUrls).toContain('/assets/tool-pdf-AAA11111.js');
    expect(pdfUrls).toContain('/assets/workbench-CSS1.css');
    expect(pdfUrls).not.toContain('/assets/tool-pdf-compress-BBB22222.js');
    expect(pdfUrls).not.toContain('/assets/qpdf-111.wasm');

    // /lock must include Vite-preloaded workbench-*.css discovered via app.js __vite__mapDeps
    const lockUrls = resolveUrls(manifest, lockEntry.assetIndexes);
    expect(lockUrls).toContain('/assets/tool-secret-locker-CCC33333.js');
    expect(lockUrls).toContain('/assets/workbench-CSS1.css');

    expect(
      verifyTwoTierOfflineManifest({
        distDir,
        manifest,
        tools,
        routesSource,
        swPrecacheUrls: ['index.html', 'about.html', 'assets/app-AAA.js'],
      }),
    ).toEqual([]);
  });

  it('discovers Vite CSS preloads from lazy toolRoute-*.js chunks outside app.js', () => {
    const distDir = createSyntheticDist();

    writeAsset(distDir, 'workbench-CSS2.css', '.w{}');
    writeAsset(distDir, 'tool-secret-locker-DDD44444.js', 'export const lock = 1;');
    writeAsset(distDir, 'app-AAA.js', 'export const shell = 1;');
    writeAsset(
      distDir,
      'toolRoute-RRR11111.js',
      `const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/tool-secret-locker-DDD44444.js","assets/workbench-CSS2.css"])))=>i.map(i=>d[i]);
       const c=()=>p(()=>import("./tool-secret-locker-DDD44444.js"),__vite__mapDeps([0,1]));`,
    );
    writeHtml(distDir, 'index.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'about.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'lock.html', ['/assets/app-AAA.js', '/assets/toolRoute-RRR11111.js']);

    const routesSource = `
      const TOOL_LOADERS = {
        lock: () => import('@suite/tool-secret-locker'),
      };
    `;
    const tools = [{ id: 'lock', route: '/lock', name: 'Secret Locker' }] as const;

    const manifest = buildTwoTierOfflineManifest({ distDir, tools, routesSource });
    const lockEntry = manifest.standard.tools.find((t) => t.toolId === 'lock');
    expect(lockEntry).toBeDefined();
    if (!lockEntry) return;

    const lockUrls = resolveUrls(manifest, lockEntry.assetIndexes);
    expect(lockUrls).toContain('/assets/tool-secret-locker-DDD44444.js');
    expect(lockUrls).toContain('/assets/workbench-CSS2.css');
  });

  it('fails verification if a > 2 MB Heavy Asset Tool is misclassified into Standard or SW precache', () => {
    const distDir = createSyntheticDist();
    writeAsset(distDir, 'app-AAA.js', 'export const shell = 1;');
    writeHtml(distDir, 'index.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'about.html', ['/assets/app-AAA.js']);

    const wasmBytes = writeAsset(distDir, 'tesseract-lstm.wasm', new Uint8Array(2_200_000));
    const trainedBytes = writeAsset(distDir, 'eng_fast.traineddata', new Uint8Array(500_000));
    writeAsset(
      distDir,
      'tool-ocr-111.js',
      'const a = "/assets/tesseract-lstm.wasm"; const b = "/assets/eng_fast.traineddata";',
    );
    writeHtml(distDir, 'ocr.html', ['/assets/app-AAA.js', '/assets/tool-ocr-111.js']);

    const tools = [{ id: 'ocr', route: '/ocr', name: 'OCR' }] as const;
    const heavyAssetsManifest = {
      version: 1 as const,
      assets: [
        {
          id: 'ocr-eng-fast',
          toolId: 'ocr',
          label: 'English OCR',
          fileName: 'eng_fast.traineddata',
          url: 'https://example.com/eng_fast.traineddata',
          sha256: 'b'.repeat(64),
          bytes: trainedBytes,
          license: 'Apache-2.0',
        },
      ],
    };

    const brokenManifest = {
      version: 3,
      heavyThresholdBytes: HEAVY_ASSET_THRESHOLD_BYTES,
      assets: [
        { url: '/assets/tesseract-lstm.wasm', bytes: wasmBytes },
        { url: '/assets/eng_fast.traineddata', bytes: trainedBytes },
      ],
      standard: {
        routes: ['/ocr'],
        assetIndexes: [0, 1],
        totalBytes: wasmBytes + trainedBytes,
        tools: [
          {
            toolId: 'ocr',
            name: 'OCR',
            route: '/ocr',
            assetIndexes: [0, 1],
            binaryBytes: wasmBytes + trainedBytes,
            totalBytes: wasmBytes + trainedBytes,
          },
        ],
      },
      heavy: [],
    };

    const errors = verifyTwoTierOfflineManifest({
      distDir,
      manifest: brokenManifest,
      tools,
      heavyAssetsManifest,
      swPrecacheUrls: ['index.html', 'assets/tesseract-lstm.wasm', 'assets/eng_fast.traineddata'],
    });

    expect(errors.some((e) => /ocr/i.test(e) && /heavy/i.test(e))).toBe(true);
    expect(errors.some((e) => /standard\.routes/i.test(e))).toBe(true);
    expect(errors.some((e) => /precache/i.test(e) && /tesseract-lstm\.wasm/i.test(e))).toBe(true);
    expect(errors.some((e) => /precache/i.test(e) && /eng_fast\.traineddata/i.test(e))).toBe(true);
  });

  it('enforces the <= 15 MB raw single-asset ceiling across dist/', () => {
    const distDir = createSyntheticDist();
    writeAsset(distDir, 'safe-model.onnx', new Uint8Array(1024));
    expect(checkSingleAssetCeiling(distDir, MAX_SINGLE_ASSET_RAW_BYTES)).toEqual([]);

    writeAsset(distDir, 'oversized.wasm', new Uint8Array(2049));
    const errors = checkSingleAssetCeiling(distDir, 2048);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('oversized.wasm');
  });

  it('uses structured Rolldown distGraph edges without scraping __vite__mapDeps and rejects v2 manifests', () => {
    const distDir = createSyntheticDist();
    writeAsset(distDir, 'app-AAA.js', 'export const shell = 1;');
    writeAsset(distDir, 'workbench-CSS9.css', '.w{}');
    writeAsset(distDir, 'ui-workbench-U1.js', 'export const ui = 1;');
    writeAsset(distDir, 'tool-secret-locker-L1.js', 'export const lock = 1;');
    writeAsset(distDir, 'ToolOfflineCue-H1.js', 'export const cue = 1;');
    writeHtml(distDir, 'index.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'about.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'lock.html', ['/assets/app-AAA.js']);

    const distGraph = extractDistGraphFromBundle(
      {
        'assets/app-AAA.js': {
          type: 'chunk',
          fileName: 'assets/app-AAA.js',
          isEntry: true,
          facadeModuleId: '/repo/apps/web/src/main.ts',
          moduleIds: ['/repo/apps/web/src/main.ts'],
          imports: [],
          dynamicImports: ['assets/tool-secret-locker-L1.js'],
          viteMetadata: { importedCss: new Set(), importedAssets: new Set() },
          code: '',
        },
        'assets/ui-workbench-U1.js': {
          type: 'chunk',
          fileName: 'assets/ui-workbench-U1.js',
          isEntry: false,
          facadeModuleId: null,
          moduleIds: ['/repo/packages/ui/src/components/WorkbenchLayout.vue'],
          imports: [],
          dynamicImports: [],
          viteMetadata: {
            importedCss: new Set(['assets/workbench-CSS9.css']),
            importedAssets: new Set(),
          },
          code: '',
        },
        'assets/tool-secret-locker-L1.js': {
          type: 'chunk',
          fileName: 'assets/tool-secret-locker-L1.js',
          isEntry: false,
          facadeModuleId: '/repo/packages/tools/tool-secret-locker/src/index.ts',
          moduleIds: ['/repo/packages/tools/tool-secret-locker/src/index.ts'],
          imports: ['assets/ui-workbench-U1.js'],
          dynamicImports: [],
          viteMetadata: { importedCss: new Set(), importedAssets: new Set() },
          code: '',
        },
        'assets/ToolOfflineCue-H1.js': {
          type: 'chunk',
          fileName: 'assets/ToolOfflineCue-H1.js',
          isEntry: false,
          facadeModuleId: '/repo/apps/web/src/components/ToolOfflineCue.vue',
          moduleIds: ['/repo/apps/web/src/components/ToolOfflineCue.vue'],
          imports: [],
          dynamicImports: [],
          viteMetadata: { importedCss: new Set(), importedAssets: new Set() },
          code: '',
        },
      },
      { toolPackagesByRoute: { '/lock': 'tool-secret-locker' } },
    );

    const tools = [{ id: 'lock', route: '/lock', name: 'Secret Locker' }] as const;

    const manifest = buildTwoTierOfflineManifest({ distDir, tools, distGraph });
    const lockEntry = manifest.standard.tools.find((t) => t.toolId === 'lock');
    expect(lockEntry).toBeDefined();
    if (!lockEntry) return;

    const lockUrls = resolveUrls(manifest, lockEntry.assetIndexes);
    expect(lockUrls).toEqual(
      expect.arrayContaining([
        '/assets/tool-secret-locker-L1.js',
        '/assets/ui-workbench-U1.js',
        '/assets/workbench-CSS9.css',
        '/assets/ToolOfflineCue-H1.js',
      ]),
    );

    expect(
      verifyTwoTierOfflineManifest({
        distDir,
        manifest,
        tools,
        distGraph,
        swPrecacheUrls: ['index.html', 'about.html', 'assets/app-AAA.js'],
      }),
    ).toEqual([]);

    const v2Errors = verifyTwoTierOfflineManifest({
      distDir,
      manifest: {
        version: 2,
        heavyThresholdBytes: HEAVY_ASSET_THRESHOLD_BYTES,
        standard: { routes: ['/lock'], assets: [], totalBytes: 0, tools: [] },
        heavy: [],
      },
      tools,
      distGraph,
    });
    expect(v2Errors).toEqual(['offline-assets.json must use schema version 3, got 2.']);
  });
});
