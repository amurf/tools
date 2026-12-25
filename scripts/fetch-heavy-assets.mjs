import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEAVY_ASSET_MAX_SINGLE_BYTES } from '../packages/core/src/index.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');

export const MAX_HEAVY_ASSET_BYTES = HEAVY_ASSET_MAX_SINGLE_BYTES;
export const DEFAULT_MANIFEST_PATH = path.join(repoRoot, 'scripts', 'heavy-assets.manifest.json');
export const DEFAULT_CACHE_DIR = path.join(repoRoot, '.cache', 'heavy-assets');
export const DEFAULT_OUTPUT_DIR = path.join(repoRoot, 'apps', 'web', 'public', 'assets');

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const SAFE_FILENAME_RE = /^[A-Za-z0-9._-]+$/;

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function assertNonEmptyString(value, field, index) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Heavy asset manifest entry[${index}].${field} must be a non-empty string.`);
  }
  return value.trim();
}

export function parseHeavyAssetsManifest(raw) {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Heavy asset manifest must be a JSON object.');
  }
  if (raw.version !== 1) {
    throw new Error(`Unsupported heavy asset manifest version: ${String(raw.version)}`);
  }
  if (!Array.isArray(raw.assets)) {
    throw new Error('Heavy asset manifest "assets" must be an array.');
  }

  const seenIds = new Set();
  const seenFileNames = new Set();
  const assets = raw.assets.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new Error(`Heavy asset manifest entry[${index}] must be an object.`);
    }

    const id = assertNonEmptyString(entry.id, 'id', index);
    const toolId = assertNonEmptyString(entry.toolId, 'toolId', index);
    const label = assertNonEmptyString(entry.label, 'label', index);
    const fileName = assertNonEmptyString(entry.fileName, 'fileName', index);
    const url = assertNonEmptyString(entry.url, 'url', index);
    const sha256 = assertNonEmptyString(entry.sha256, 'sha256', index).toLowerCase();
    const license = assertNonEmptyString(entry.license, 'license', index);

    if (!SAFE_FILENAME_RE.test(fileName) || fileName.includes('..') || fileName.startsWith('.')) {
      throw new Error(
        `Heavy asset manifest entry[${index}].fileName must be a single safe filename: ${fileName}`,
      );
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error(`Heavy asset manifest entry[${index}].url is not a valid URL: ${url}`);
    }
    if (parsedUrl.protocol !== 'https:') {
      throw new Error(
        `Heavy asset manifest entry[${index}].url must use pinned https:// protocol: ${url}`,
      );
    }

    if (!SHA256_HEX_RE.test(sha256)) {
      throw new Error(
        `Heavy asset manifest entry[${index}].sha256 must be a 64-character lowercase hex digest.`,
      );
    }

    if (!Number.isInteger(entry.bytes) || entry.bytes <= 0) {
      throw new Error(`Heavy asset manifest entry[${index}].bytes must be a positive integer.`);
    }
    if (entry.bytes > MAX_HEAVY_ASSET_BYTES) {
      throw new Error(
        `Heavy asset "${id}" exceeds the 15 MB raw single-asset ceiling (${entry.bytes} > ${MAX_HEAVY_ASSET_BYTES}).`,
      );
    }

    if (seenIds.has(id)) {
      throw new Error(`Duplicate heavy asset id in manifest: ${id}`);
    }
    if (seenFileNames.has(fileName)) {
      throw new Error(`Duplicate heavy asset fileName in manifest: ${fileName}`);
    }
    seenIds.add(id);
    seenFileNames.add(fileName);

    return {
      id,
      toolId,
      label,
      fileName,
      url,
      sha256,
      bytes: entry.bytes,
      license,
    };
  });

  return { version: 1, assets };
}

export function readHeavyAssetsManifest(manifestPath = DEFAULT_MANIFEST_PATH) {
  if (!existsSync(manifestPath)) {
    return { version: 1, assets: [] };
  }
  const raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return parseHeavyAssetsManifest(raw);
}

function verifyBytes(entry, bytes, sourceLabel) {
  if (bytes.byteLength > MAX_HEAVY_ASSET_BYTES) {
    throw new Error(
      `${sourceLabel} asset "${entry.fileName}" exceeds 15 MB raw ceiling (${bytes.byteLength} bytes).`,
    );
  }
  if (bytes.byteLength !== entry.bytes) {
    throw new Error(
      `${sourceLabel} asset "${entry.fileName}" byte length mismatch: expected ${entry.bytes}, got ${bytes.byteLength}.`,
    );
  }
  const actualSha = sha256Hex(bytes);
  if (actualSha !== entry.sha256) {
    throw new Error(
      `${sourceLabel} asset "${entry.fileName}" SHA-256 mismatch: expected ${entry.sha256}, got ${actualSha}.`,
    );
  }
}

function cleanStaleOutputs(outputDir, expectedFileNames) {
  if (!existsSync(outputDir)) return;
  for (const existing of readdirSync(outputDir)) {
    if (!expectedFileNames.has(existing)) {
      rmSync(path.join(outputDir, existing), { force: true });
    }
  }
}

export async function fetchHeavyAssets(options = {}) {
  const manifestPath = options.manifestPath ?? DEFAULT_MANIFEST_PATH;
  const cacheDir = options.cacheDir ?? DEFAULT_CACHE_DIR;
  const outputDir = options.outputDir ?? DEFAULT_OUTPUT_DIR;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const logger = options.logger ?? ((msg) => console.log(msg));

  const manifest = readHeavyAssetsManifest(manifestPath);
  const expectedFileNames = new Set(manifest.assets.map((entry) => entry.fileName));

  if (manifest.assets.length === 0) {
    cleanStaleOutputs(outputDir, expectedFileNames);
    logger('Heavy assets manifest has 0 entries; skipping fetch.');
    return { fetched: [], cached: [], totalBytes: 0 };
  }

  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(outputDir, { recursive: true });

  const fetched = [];
  const cached = [];
  let totalBytes = 0;

  for (const entry of manifest.assets) {
    const cacheFile = path.join(cacheDir, `${entry.sha256}-${entry.fileName}`);
    const outFile = path.join(outputDir, entry.fileName);

    if (existsSync(cacheFile)) {
      const cachedBytes = new Uint8Array(readFileSync(cacheFile));
      verifyBytes(entry, cachedBytes, 'Cached');
      copyFileSync(cacheFile, outFile);
      cached.push(entry.fileName);
      totalBytes += cachedBytes.byteLength;
      logger(`Heavy asset cache hit: ${entry.fileName} (${entry.bytes} B)`);
      continue;
    }

    if (typeof fetchImpl !== 'function') {
      throw new Error('fetch is not available in this Node runtime.');
    }

    logger(`Fetching heavy asset: ${entry.fileName} from ${entry.url}`);
    const response = await fetchImpl(entry.url);
    if (!response.ok) {
      throw new Error(
        `Failed to fetch heavy asset "${entry.fileName}" (${response.status} ${response.statusText}).`,
      );
    }

    const downloadedBytes = new Uint8Array(await response.arrayBuffer());
    verifyBytes(entry, downloadedBytes, 'Downloaded');

    const tmpFile = `${cacheFile}.tmp-${process.pid}-${Date.now()}`;
    writeFileSync(tmpFile, downloadedBytes);
    renameSync(tmpFile, cacheFile);
    copyFileSync(cacheFile, outFile);

    fetched.push(entry.fileName);
    totalBytes += downloadedBytes.byteLength;
  }

  cleanStaleOutputs(outputDir, expectedFileNames);

  return { fetched, cached, totalBytes };
}

function parseCliOutDir(argv) {
  const index = argv.indexOf('--out-dir');
  if (index !== -1 && argv[index + 1]) {
    return path.resolve(argv[index + 1]);
  }
  return DEFAULT_OUTPUT_DIR;
}

async function main() {
  const outputDir = parseCliOutDir(process.argv.slice(2));
  try {
    await fetchHeavyAssets({ outputDir });
  } catch (error) {
    console.error(
      `Heavy asset fetch FAILED: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  await main();
}
