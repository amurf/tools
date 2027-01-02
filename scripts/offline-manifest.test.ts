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
  const distDir = mkdtempSync(path.join(tmpdir(), 'tools-offline-manifest-'));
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

function makeChunk(
  fileName: string,
  opts: {
    readonly isEntry?: boolean;
    readonly facadeModuleId?: string | null;
    readonly moduleIds?: readonly string[];
    readonly imports?: readonly string[];
    readonly dynamicImports?: readonly string[];
    readonly importedCss?: readonly string[];
    readonly importedAssets?: readonly string[];
    readonly code?: string;
  } = {},
) {
  return {
    type: 'chunk',
    fileName: `assets/${fileName}`,
    isEntry: opts.isEntry ?? false,
    facadeModuleId: opts.facadeModuleId ?? null,
    moduleIds: opts.moduleIds ?? (opts.facadeModuleId ? [opts.facadeModuleId] : []),
    imports: (opts.imports ?? []).map((f) => `assets/${f}`),
    dynamicImports: (opts.dynamicImports ?? []).map((f) => `assets/${f}`),
    viteMetadata: {
      importedCss: new Set((opts.importedCss ?? []).map((f) => `assets/${f}`)),
      importedAssets: new Set((opts.importedAssets ?? []).map((f) => `assets/${f}`)),
    },
    code: opts.code ?? '',
  };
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

    writeAsset(distDir, 'app-AAA.js', 'export const shell = 1;');
    writeAsset(distDir, 'app-AAA.css', 'body{}');
    writeAsset(distDir, 'workbench-BBB.css', '.w{}');
    writeHtml(distDir, 'index.html', ['/assets/app-AAA.js', '/assets/app-AAA.css']);
    writeHtml(distDir, 'about.html', ['/assets/app-AAA.js', '/assets/app-AAA.css']);

    const mozjpegBytes = writeAsset(distDir, 'mozjpeg-111.wasm', new Uint8Array(600 * 1024));
    writeAsset(distDir, 'compress.worker-111.js', 'const w = "/assets/mozjpeg-111.wasm";');
    writeAsset(distDir, 'tool-image-compress-111.js', 'export const compress = 1;');
    writeHtml(distDir, 'compress.html', ['/assets/app-AAA.js']);

    const ortWasmBytes = writeAsset(distDir, 'ort-wasm-simd-222.wasm', new Uint8Array(1500 * 1024));
    const onnxBytes = writeAsset(distDir, 'u2netp-int8.onnx', new Uint8Array(1200 * 1024));
    writeAsset(distDir, 'bg.worker-222.js', 'const u = "/assets/ort-wasm-simd-222.wasm";');
    writeAsset(distDir, 'tool-bg-222.js', 'export const bg = 1;');
    writeHtml(distDir, 'bg.html', ['/assets/app-AAA.js']);

    const distGraph = extractDistGraphFromBundle(
      {
        'assets/app-AAA.js': makeChunk('app-AAA.js', {
          isEntry: true,
          facadeModuleId: '/repo/apps/web/src/main.ts',
          importedCss: ['app-AAA.css'],
        }),
        'assets/compress.worker-111.js': makeChunk('compress.worker-111.js', {
          code: 'const w = "/assets/mozjpeg-111.wasm";',
        }),
        'assets/tool-image-compress-111.js': makeChunk('tool-image-compress-111.js', {
          facadeModuleId: '/repo/packages/tools/image-compress/src/index.ts',
          imports: ['app-AAA.js'],
          importedCss: ['workbench-BBB.css'],
          code: 'const worker = "/assets/compress.worker-111.js";',
        }),
        'assets/bg.worker-222.js': makeChunk('bg.worker-222.js', {
          code: 'const u = "/assets/ort-wasm-simd-222.wasm";',
        }),
        'assets/tool-bg-222.js': makeChunk('tool-bg-222.js', {
          facadeModuleId: '/repo/packages/tools/bg/src/index.ts',
          imports: ['app-AAA.js'],
          importedCss: ['workbench-BBB.css'],
          code: 'const w = "/assets/bg.worker-222.js"; const m = "/assets/u2netp-int8.onnx";',
        }),
      },
      { toolPackagesByRoute: { '/compress': 'image-compress', '/bg': 'bg' } },
    );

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

    const manifest = buildTwoTierOfflineManifest({
      distDir,
      tools,
      heavyAssetsManifest,
      distGraph,
    });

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
    if (!compressEntry) throw new Error('Expected standard compress entry');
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
    if (!bgEntry) throw new Error('Expected heavy bg entry');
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

    const errors = verifyTwoTierOfflineManifest({
      distDir,
      manifest,
      tools,
      heavyAssetsManifest,
      distGraph,
      swPrecacheUrls: ['index.html', 'about.html', 'assets/app-AAA.js', 'assets/app-AAA.css'],
    });
    expect(errors).toEqual([]);
  });

  it('isolates sibling tool-pdf and tool-pdf-compress chunks and traces shared workbench CSS and helper chunks via distGraph', () => {
    const distDir = createSyntheticDist();

    writeAsset(distDir, 'app-AAA.js', 'export const shell = 1;');
    writeAsset(distDir, 'workbench-CSS1.css', '.w{}');
    writeAsset(distDir, 'ui-workbench-U1.js', 'export const ui = 1;');
    writeAsset(distDir, 'qpdf-111.wasm', new Uint8Array(1_300_000));
    writeAsset(distDir, 'tool-pdf-AAA11111.js', 'export const pdf = 1;');
    writeAsset(distDir, 'tool-pdf-compress-BBB22222.js', 'export const c = 1;');
    writeAsset(distDir, 'tool-secret-locker-CCC33333.js', 'export const lock = 1;');
    writeAsset(distDir, 'ToolOfflineCue-H1.js', 'export const cue = 1;');
    writeHtml(distDir, 'index.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'about.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'pdf.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'pdf-compress.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'lock.html', ['/assets/app-AAA.js']);

    const distGraph = extractDistGraphFromBundle(
      {
        'assets/app-AAA.js': makeChunk('app-AAA.js', {
          isEntry: true,
          facadeModuleId: '/repo/apps/web/src/main.ts',
        }),
        'assets/ui-workbench-U1.js': makeChunk('ui-workbench-U1.js', {
          moduleIds: ['/repo/packages/ui/src/components/FileDropzone.vue'],
          importedCss: ['workbench-CSS1.css'],
        }),
        'assets/tool-pdf-AAA11111.js': makeChunk('tool-pdf-AAA11111.js', {
          facadeModuleId: '/repo/packages/tools/pdf/src/index.ts',
          imports: ['ui-workbench-U1.js'],
        }),
        'assets/tool-pdf-compress-BBB22222.js': makeChunk('tool-pdf-compress-BBB22222.js', {
          facadeModuleId: '/repo/packages/tools/pdf-compress/src/index.ts',
          imports: ['ui-workbench-U1.js'],
          code: 'const q = "/assets/qpdf-111.wasm";',
        }),
        'assets/tool-secret-locker-CCC33333.js': makeChunk('tool-secret-locker-CCC33333.js', {
          facadeModuleId: '/repo/packages/tools/secret-locker/src/index.ts',
          imports: ['ui-workbench-U1.js'],
        }),
        'assets/ToolOfflineCue-H1.js': makeChunk('ToolOfflineCue-H1.js', {
          facadeModuleId: '/repo/apps/web/src/components/ToolOfflineCue.vue',
        }),
      },
      {
        toolPackagesByRoute: {
          '/pdf': 'pdf',
          '/pdf-compress': 'pdf-compress',
          '/lock': 'secret-locker',
        },
      },
    );

    const tools = [
      { id: 'pdf', route: '/pdf', name: 'PDF Organizer & Redactor' },
      { id: 'pdf-compress', route: '/pdf-compress', name: 'PDF Size Compressor' },
      { id: 'lock', route: '/lock', name: 'Secret Locker' },
    ] as const;

    const manifest = buildTwoTierOfflineManifest({ distDir, tools, distGraph });
    const pdfEntry = manifest.standard.tools.find((t) => t.toolId === 'pdf');
    const compressEntry = manifest.standard.tools.find((t) => t.toolId === 'pdf-compress');
    const lockEntry = manifest.standard.tools.find((t) => t.toolId === 'lock');

    expect(pdfEntry).toBeDefined();
    expect(compressEntry).toBeDefined();
    expect(lockEntry).toBeDefined();
    if (!pdfEntry || !compressEntry || !lockEntry) return;

    expect(pdfEntry.binaryBytes).toBe(0);
    const pdfUrls = resolveUrls(manifest, pdfEntry.assetIndexes);
    expect(pdfUrls).toEqual(
      expect.arrayContaining([
        '/assets/tool-pdf-AAA11111.js',
        '/assets/ui-workbench-U1.js',
        '/assets/workbench-CSS1.css',
        '/assets/ToolOfflineCue-H1.js',
      ]),
    );
    expect(pdfUrls).not.toContain('/assets/tool-pdf-compress-BBB22222.js');
    expect(pdfUrls).not.toContain('/assets/qpdf-111.wasm');

    const lockUrls = resolveUrls(manifest, lockEntry.assetIndexes);
    expect(lockUrls).toEqual(
      expect.arrayContaining([
        '/assets/tool-secret-locker-CCC33333.js',
        '/assets/workbench-CSS1.css',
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

  it('fails verification if a > 2 MB Heavy Asset Tool is misclassified into Standard or SW precache', () => {
    const distDir = createSyntheticDist();
    writeAsset(distDir, 'app-AAA.js', 'export const shell = 1;');
    writeHtml(distDir, 'index.html', ['/assets/app-AAA.js']);
    writeHtml(distDir, 'about.html', ['/assets/app-AAA.js']);

    const wasmBytes = writeAsset(distDir, 'tesseract-lstm.wasm', new Uint8Array(2_200_000));
    const trainedBytes = writeAsset(distDir, 'eng_fast.traineddata', new Uint8Array(500_000));
    writeAsset(distDir, 'tool-ocr-111.js', 'export const ocr = 1;');
    writeHtml(distDir, 'ocr.html', ['/assets/app-AAA.js']);

    const distGraph = extractDistGraphFromBundle(
      {
        'assets/app-AAA.js': makeChunk('app-AAA.js', {
          isEntry: true,
          facadeModuleId: '/repo/apps/web/src/main.ts',
        }),
        'assets/tool-ocr-111.js': makeChunk('tool-ocr-111.js', {
          facadeModuleId: '/repo/packages/tools/ocr/src/index.ts',
          code: 'const a = "/assets/tesseract-lstm.wasm"; const b = "/assets/eng_fast.traineddata";',
        }),
      },
      { toolPackagesByRoute: { '/ocr': 'ocr' } },
    );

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
      distGraph,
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
});
