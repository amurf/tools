import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import {
  HEAVY_RUNTIME_LEDGER_THRESHOLD_BYTES,
  LOW_PRECACHE_RAW_HEADROOM_BYTES,
  MAX_PRECACHE_RAW_BYTES,
  collectHeavyRuntimeLedger,
  deriveExpectedToolPackageByPageFromGraph,
  detectHeavyShellVueExports,
  formatHeavyRuntimeLedger,
  formatPrecacheRawHeadroom,
} from './check-bundle-budget.mjs';
import { extractDistGraphFromBundle } from './dist-graph.mjs';

const tempDirs: string[] = [];

function createTempAssetsDir(files: Record<string, Buffer>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'tools-ledger-'));
  tempDirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('check-bundle-budget Heavy Runtime Ledger & dist-graph package derivation', () => {
  it('collects only lazy assets > 200 KB raw, classifies kinds, and sorts deterministically', () => {
    const dir = createTempAssetsDir({
      'app-entry.js': Buffer.alloc(250 * 1024, 0x61),
      'small-200kb.js': Buffer.alloc(HEAVY_RUNTIME_LEDGER_THRESHOLD_BYTES, 0x61),
      'pdf-worker-abc.mjs': Buffer.alloc(320 * 1024, 0x62),
      'mozjpeg-enc.wasm': Buffer.alloc(210 * 1024, 0x63),
      'u2netp-int8.onnx': Buffer.alloc(320 * 1024, 0x64),
    });

    const entries = collectHeavyRuntimeLedger(dir, {
      excludeNames: new Set(['app-entry.js']),
    });

    expect(entries.map((entry) => ({ file: entry.file, kind: entry.kind }))).toEqual([
      { file: 'pdf-worker-abc.mjs', kind: 'JS' },
      { file: 'u2netp-int8.onnx', kind: 'Model/Data' },
      { file: 'mozjpeg-enc.wasm', kind: 'WASM' },
    ]);

    for (const entry of entries) {
      expect(entry.rawBytes).toBeGreaterThan(HEAVY_RUNTIME_LEDGER_THRESHOLD_BYTES);
      expect(entry.gzBytes).toBeGreaterThan(0);
    }

    const table = formatHeavyRuntimeLedger(entries);
    expect(table).toContain('Heavy Runtime Ledger (> 200.00 KB raw lazy assets');
    expect(table).toContain('pdf-worker-abc.mjs');
    expect(table).toContain('u2netp-int8.onnx');
    expect(table).toContain('mozjpeg-enc.wasm');
    expect(table).toContain('WASM');
    expect(table).toContain('Model/Data');
  });

  it('derives expectedToolPackageByPage directly from distGraph.toolPackagesByRoute', () => {
    const graph = extractDistGraphFromBundle(
      {},
      {
        toolPackagesByRoute: {
          '/pdf': 'pdf',
          '/pdf-compress': 'pdf-compress',
          '/compress': 'image-compress',
        },
      },
    );

    const map = deriveExpectedToolPackageByPageFromGraph(graph, [
      { id: 'pdf', route: '/pdf', name: 'PDF Organizer', category: 'pdf' },
      { id: 'pdf-compress', route: '/pdf-compress', name: 'PDF Compressor', category: 'pdf' },
      { id: 'compress', route: '/compress', name: 'Image Compress', category: 'images' },
      { id: 'sign', route: '/sign', name: 'PDF Signer', category: 'pdf' },
    ]);

    expect(map).toEqual({
      'pdf.html': 'pdf',
      'pdf-compress.html': 'pdf-compress',
      'compress.html': 'image-compress',
      'sign.html': 'sign',
    });
  });

  it('detects heavy hoisted Vue exports without false-positiving on vue-router reactive internals', () => {
    const cleanAppCode = 'const r = { __v_raw: 1, findLastIndex() {}, name: s.name };';
    expect(detectHeavyShellVueExports(cleanAppCode)).toEqual([]);

    expect(
      detectHeavyShellVueExports(
        '/* teleport start anchor */ "Async component timed out" "transition-group"',
      ),
    ).toEqual(['Teleport', 'defineAsyncComponent', 'TransitionGroup']);
  });

  it('warns when SW precache raw headroom drops below the low-headroom threshold', () => {
    const tight = formatPrecacheRawHeadroom(
      MAX_PRECACHE_RAW_BYTES - (LOW_PRECACHE_RAW_HEADROOM_BYTES - 1),
    );
    expect(tight).toContain('[WARN: low precache raw headroom]');

    const healthy = formatPrecacheRawHeadroom(
      MAX_PRECACHE_RAW_BYTES - LOW_PRECACHE_RAW_HEADROOM_BYTES,
    );
    expect(healthy).not.toContain('[WARN:');

    const over = formatPrecacheRawHeadroom(MAX_PRECACHE_RAW_BYTES + 128);
    expect(over).toBe('-128 B headroom');
  });
});
