import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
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

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('two-tier offline-assets.json classification & budget gates', () => {
  it('classifies Standard Tools (<= 2 MB raw binary/model) separately from Heavy Asset Tools (> 2 MB raw)', () => {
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

    expect(manifest.version).toBe(2);
    expect(manifest.heavyThresholdBytes).toBe(HEAVY_ASSET_THRESHOLD_BYTES);
    expect(manifest.standard.routes).toEqual(['/compress']);
    expect(manifest.standard.assets.map((a) => a.url)).toContain('/assets/mozjpeg-111.wasm');
    expect(manifest.standard.assets.map((a) => a.url)).not.toContain(
      '/assets/ort-wasm-simd-222.wasm',
    );
    expect(manifest.standard.assets.map((a) => a.url)).not.toContain('/assets/u2netp-int8.onnx');
    expect(manifest.standard.assets.map((a) => a.url)).not.toContain('/assets/tool-bg-222.js');
    expect(manifest.standard.tools).toHaveLength(1);
    const compressEntry = manifest.standard.tools[0];
    expect(compressEntry.toolId).toBe('compress');
    expect(compressEntry.route).toBe('/compress');
    expect(compressEntry.binaryBytes).toBe(mozjpegBytes);
    expect(compressEntry.assets.map((a) => a.url)).toEqual(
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
    expect(bgEntry.assets.map((a) => a.url)).toEqual(
      expect.arrayContaining([
        '/assets/ort-wasm-simd-222.wasm',
        '/assets/u2netp-int8.onnx',
        '/assets/bg.worker-222.js',
        '/assets/tool-bg-222.js',
      ]),
    );
    expect(mozjpegBytes).toBe(600 * 1024);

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
      version: 2,
      heavyThresholdBytes: HEAVY_ASSET_THRESHOLD_BYTES,
      standard: {
        routes: ['/ocr'],
        assets: [
          { url: '/assets/tesseract-lstm.wasm', bytes: wasmBytes },
          { url: '/assets/eng_fast.traineddata', bytes: trainedBytes },
        ],
        totalBytes: wasmBytes + trainedBytes,
        tools: [
          {
            toolId: 'ocr',
            name: 'OCR',
            route: '/ocr',
            assets: [
              { url: '/assets/tesseract-lstm.wasm', bytes: wasmBytes },
              { url: '/assets/eng_fast.traineddata', bytes: trainedBytes },
            ],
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

    // Use a smaller custom cap in unit test to avoid allocating 16 MB in memory while verifying exact boundary logic
    writeAsset(distDir, 'oversized.wasm', new Uint8Array(2049));
    const errors = checkSingleAssetCeiling(distDir, 2048);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('oversized.wasm');
  });
});
