import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import {
  HEAVY_RUNTIME_LEDGER_THRESHOLD_BYTES,
  collectHeavyRuntimeLedger,
  deriveExpectedToolPrefixByPage,
  detectHeavyShellVueExports,
  formatHeavyRuntimeLedger,
} from './check-bundle-budget.mjs';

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

describe('check-bundle-budget Heavy Runtime Ledger & route prefix derivation', () => {
  it('collects only lazy assets > 200 KB raw, classifies kinds, and sorts deterministically', () => {
    const dir = createTempAssetsDir({
      'app-entry.js': Buffer.alloc(250 * 1024, 0x61), // excluded as Shell entry
      'small-200kb.js': Buffer.alloc(HEAVY_RUNTIME_LEDGER_THRESHOLD_BYTES, 0x61), // exactly 200 KB -> not > 200 KB
      'pdf-worker-abc.mjs': Buffer.alloc(320 * 1024, 0x62),
      'mozjpeg-enc.wasm': Buffer.alloc(210 * 1024, 0x63),
      'u2netp-int8.onnx': Buffer.alloc(320 * 1024, 0x64), // same raw size as pdf-worker -> alphabetical tie-break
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

  it('derives expectedToolPrefixByPage dynamically from routes.ts and TOOLS', () => {
    const routesSource = `
      export const routes = [
        { path: '/', component: () => import('./pages/IndexPage.vue') },
        { path: '/pdf', component: () => import('@tools/pdf') },
        { path: '/compress', component: () => import('@tools/image-compress') },
        { path: '/sign', component: () => import('@tools/sign') },
      ];
    `;

    const map = deriveExpectedToolPrefixByPage(routesSource, [
      { id: 'pdf', route: '/pdf' },
      { id: 'compress', route: '/compress' },
      { id: 'sign', route: '/sign' },
    ]);

    expect(map).toEqual({
      'pdf.html': 'tool-pdf-',
      'compress.html': 'tool-image-compress-',
      'sign.html': 'tool-sign-',
    });

    const loaderMapSource = `
      const TOOL_LOADERS = {
        pdf: () => import('@tools/pdf'),
        'pdf-compress': () => import('@tools/pdf-compress'),
        compress: () => import('@tools/image-compress'),
      };
    `;
    expect(
      deriveExpectedToolPrefixByPage(loaderMapSource, [
        { id: 'pdf', route: '/pdf' },
        { id: 'pdf-compress', route: '/pdf-compress' },
        { id: 'compress', route: '/compress' },
      ]),
    ).toEqual({
      'pdf.html': 'tool-pdf-',
      'pdf-compress.html': 'tool-pdf-compress-',
      'compress.html': 'tool-image-compress-',
    });
  });

  it('detects heavy hoisted Vue exports without false-positiving on vue-router reactive internals', () => {
    const cleanAppCode = 'const r = { __v_raw: 1, findLastIndex() {}, name: s.name };';
    expect(detectHeavyShellVueExports(cleanAppCode)).toEqual([]);

    expect(
      detectHeavyShellVueExports(
        '/* teleport start anchor */ "Async component timed out" "transition-group" createSlots() `onUpdate:${name}`',
      ),
    ).toEqual([
      'Teleport',
      'defineAsyncComponent',
      'TransitionGroup',
      'createSlots',
      'useModel (defineModel)',
    ]);
  });
});
