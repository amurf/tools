import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  MAX_HEAVY_ASSET_BYTES,
  fetchHeavyAssets,
  parseHeavyAssetsManifest,
  readHeavyAssetsManifest,
} from './fetch-heavy-assets.mjs';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'suite-heavy-assets-'));
  tempDirs.push(dir);
  return dir;
}

function digestOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function makeManifestFile(
  dir: string,
  entries: ReadonlyArray<{
    readonly id: string;
    readonly toolId: string;
    readonly label: string;
    readonly fileName: string;
    readonly url: string;
    readonly sha256: string;
    readonly bytes: number;
    readonly license: string;
  }>,
): string {
  const manifestPath = path.join(dir, 'heavy-assets.manifest.json');
  writeFileSync(manifestPath, JSON.stringify({ version: 1, assets: entries }, null, 2));
  return manifestPath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('fetch-heavy-assets', () => {
  it('reads the checked-in heavy-assets.manifest.json with pinned bg and ocr models', () => {
    const manifestPath = path.resolve(process.cwd(), 'scripts/heavy-assets.manifest.json');
    expect(existsSync(manifestPath)).toBe(true);

    const manifest = readHeavyAssetsManifest(manifestPath);
    expect(manifest.version).toBe(1);
    expect(manifest.assets.map((asset) => asset.toolId).toSorted()).toEqual(['bg', 'ocr']);
    for (const asset of manifest.assets) {
      expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(asset.bytes).toBeGreaterThan(0);
      expect(asset.bytes).toBeLessThanOrEqual(MAX_HEAVY_ASSET_BYTES);
    }
  });

  it('acts as a fast no-op without calling fetch when the manifest has zero entries', async () => {
    const root = createTempDir();
    const manifestPath = makeManifestFile(root, []);
    const cacheDir = path.join(root, 'cache');
    const outputDir = path.join(root, 'out');
    const fetchImpl = vi.fn<typeof fetch>();

    const result = await fetchHeavyAssets({
      manifestPath,
      cacheDir,
      outputDir,
      fetchImpl,
      logger: () => {},
    });

    expect(result).toEqual({ fetched: [], cached: [], totalBytes: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(existsSync(outputDir)).toBe(false);
  });

  it('fetches pinned assets, verifies SHA-256, caches them, and skips network on cache hit', async () => {
    const root = createTempDir();
    const payload = new Uint8Array([0x08, 0x07, 0x12, 0x04, 0x4f, 0x4e, 0x4e, 0x58]);
    const expectedSha = digestOf(payload);
    const manifestPath = makeManifestFile(root, [
      {
        id: 'bg-u2netp-int8',
        toolId: 'bg',
        label: 'Background removal model (u2netp int8)',
        fileName: 'u2netp-int8.onnx',
        url: 'https://example.com/releases/v1/u2netp-int8.onnx',
        sha256: expectedSha,
        bytes: payload.byteLength,
        license: 'Apache-2.0',
      },
    ]);
    const cacheDir = path.join(root, 'cache');
    const outputDir = path.join(root, 'out');
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(payload, { status: 200 }));

    // Cold run: downloads and populates cache + outputDir
    const first = await fetchHeavyAssets({
      manifestPath,
      cacheDir,
      outputDir,
      fetchImpl,
      logger: () => {},
    });
    expect(first).toEqual({
      fetched: ['u2netp-int8.onnx'],
      cached: [],
      totalBytes: payload.byteLength,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(readFileSync(path.join(outputDir, 'u2netp-int8.onnx')))).toEqual(payload);

    // Warm run: removes outputDir to prove copy comes purely from local cache with zero fetches
    rmSync(outputDir, { recursive: true, force: true });
    const second = await fetchHeavyAssets({
      manifestPath,
      cacheDir,
      outputDir,
      fetchImpl,
      logger: () => {},
    });
    expect(second).toEqual({
      fetched: [],
      cached: ['u2netp-int8.onnx'],
      totalBytes: payload.byteLength,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(readFileSync(path.join(outputDir, 'u2netp-int8.onnx')))).toEqual(payload);
  });

  it('rejects a tampered network download whose SHA-256 does not match the manifest', async () => {
    const root = createTempDir();
    const expectedPayload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const tamperedPayload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 9]);
    const manifestPath = makeManifestFile(root, [
      {
        id: 'ocr-eng-fast',
        toolId: 'ocr',
        label: 'English OCR fast model',
        fileName: 'eng_fast.traineddata',
        url: 'https://example.com/releases/v1/eng_fast.traineddata',
        sha256: digestOf(expectedPayload),
        bytes: expectedPayload.byteLength,
        license: 'Apache-2.0',
      },
    ]);
    const cacheDir = path.join(root, 'cache');
    const outputDir = path.join(root, 'out');
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(tamperedPayload, { status: 200 }),
    );

    await expect(
      fetchHeavyAssets({
        manifestPath,
        cacheDir,
        outputDir,
        fetchImpl,
        logger: () => {},
      }),
    ).rejects.toThrow(/sha-256 mismatch/i);

    expect(existsSync(path.join(outputDir, 'eng_fast.traineddata'))).toBe(false);
  });

  it('rejects a tampered cached file rather than copying corrupted bytes', async () => {
    const root = createTempDir();
    const payload = new Uint8Array([10, 20, 30, 40]);
    const expectedSha = digestOf(payload);
    const manifestPath = makeManifestFile(root, [
      {
        id: 'ocr-eng-fast',
        toolId: 'ocr',
        label: 'English OCR fast model',
        fileName: 'eng_fast.traineddata',
        url: 'https://example.com/releases/v1/eng_fast.traineddata',
        sha256: expectedSha,
        bytes: payload.byteLength,
        license: 'Apache-2.0',
      },
    ]);
    const cacheDir = path.join(root, 'cache');
    const outputDir = path.join(root, 'out');
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(payload, { status: 200 }));

    await fetchHeavyAssets({ manifestPath, cacheDir, outputDir, fetchImpl, logger: () => {} });

    // Corrupt the cached file on disk
    const cachedFile = path.join(cacheDir, `${expectedSha}-eng_fast.traineddata`);
    writeFileSync(cachedFile, new Uint8Array([10, 20, 30, 99]));
    rmSync(outputDir, { recursive: true, force: true });

    await expect(
      fetchHeavyAssets({ manifestPath, cacheDir, outputDir, fetchImpl, logger: () => {} }),
    ).rejects.toThrow(/cached.*sha-256 mismatch/i);
    expect(existsSync(path.join(outputDir, 'eng_fast.traineddata'))).toBe(false);
  });

  it('rejects manifest entries exceeding the 15 MB raw ceiling or using unsafe filenames/URLs', () => {
    const validEntry = {
      id: 'bg-model',
      toolId: 'bg',
      label: 'Model',
      fileName: 'model.onnx',
      url: 'https://example.com/model.onnx',
      sha256: 'a'.repeat(64),
      bytes: 1024,
      license: 'MIT',
    };

    expect(() =>
      parseHeavyAssetsManifest({
        version: 1,
        assets: [{ ...validEntry, bytes: MAX_HEAVY_ASSET_BYTES + 1 }],
      }),
    ).toThrow(/15 MB/i);

    expect(() =>
      parseHeavyAssetsManifest({
        version: 1,
        assets: [{ ...validEntry, fileName: '../escape.onnx' }],
      }),
    ).toThrow(/fileName/i);

    expect(() =>
      parseHeavyAssetsManifest({
        version: 1,
        assets: [{ ...validEntry, url: 'http://insecure.example.com/model.onnx' }],
      }),
    ).toThrow(/https/i);
  });
});
