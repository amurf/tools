import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import {
  collectReachableToolAssets,
  collectTransitiveStaticJsFiles,
  extractDistGraphFromBundle,
  getSharedToolHelperChunksFromGraph,
  getToolEntryChunksFromGraph,
  readDistGraph,
  writeDistGraph,
} from './dist-graph.mjs';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'suite-dist-graph-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('scripts/dist-graph', () => {
  it('extracts structured Rolldown OutputBundle metadata, round-trips JSON, and traverses reachable tool & static JS graphs without regex scraping', () => {
    const dir = makeTempDir();
    const assetsDir = path.join(dir, 'dist', 'assets');
    mkdirSync(assetsDir, { recursive: true });

    const graph = extractDistGraphFromBundle({
      'assets/app-SHELL.js': {
        type: 'chunk',
        fileName: 'assets/app-SHELL.js',
        isEntry: true,
        facadeModuleId: '/repo/apps/web/src/main.ts',
        moduleIds: ['/repo/apps/web/src/main.ts'],
        imports: [],
        dynamicImports: ['assets/tool-pdf-AAA.js'],
        viteMetadata: { importedCss: new Set(['assets/app-SHELL.css']), importedAssets: new Set() },
        code: '/* minified without __vite__mapDeps */',
      },
      'assets/tool-pdf-AAA.js': {
        type: 'chunk',
        fileName: 'assets/tool-pdf-AAA.js',
        isEntry: false,
        facadeModuleId: '/repo/packages/tools/tool-pdf/src/index.ts',
        moduleIds: ['/repo/packages/tools/tool-pdf/src/index.ts'],
        imports: ['assets/ui-workbench-BBB.js'],
        dynamicImports: ['assets/engine-pdf-CCC.js'],
        viteMetadata: {
          importedCss: new Set(['assets/workbench-CSS.css']),
          importedAssets: new Set(),
        },
        code: '',
      },
      'assets/ui-workbench-BBB.js': {
        type: 'chunk',
        fileName: 'assets/ui-workbench-BBB.js',
        isEntry: false,
        facadeModuleId: null,
        moduleIds: ['/repo/packages/ui/src/components/FileDropzone.vue'],
        imports: ['assets/app-SHELL.js'],
        dynamicImports: [],
        viteMetadata: { importedCss: new Set(), importedAssets: new Set() },
        code: '',
      },
      'assets/engine-pdf-CCC.js': {
        type: 'chunk',
        fileName: 'assets/engine-pdf-CCC.js',
        isEntry: false,
        facadeModuleId: '/repo/packages/engines/engine-pdf/src/index.ts',
        moduleIds: ['/repo/packages/engines/engine-pdf/src/index.ts'],
        imports: [],
        dynamicImports: [],
        viteMetadata: {
          importedCss: new Set(),
          importedAssets: new Set(['assets/pdf.worker-DDD.mjs']),
        },
        code: 'const w = "/assets/qpdf-EEE.wasm";',
      },
      'assets/offline-ui-FFF.js': {
        type: 'chunk',
        fileName: 'assets/offline-ui-FFF.js',
        isEntry: false,
        facadeModuleId: '/repo/apps/web/src/offline-ui.ts',
        moduleIds: ['/repo/apps/web/src/offline-ui.ts'],
        imports: [],
        dynamicImports: [],
        viteMetadata: { importedCss: new Set(), importedAssets: new Set() },
        code: '',
      },
    });

    const graphPath = path.join(dir, '.cache', 'dist-graph.json');
    writeDistGraph(graphPath, graph);
    const loaded = readDistGraph(graphPath);
    expect(loaded).toEqual(graph);

    expect(getToolEntryChunksFromGraph(loaded, 'tool-pdf')).toEqual(['tool-pdf-AAA.js']);
    expect(getSharedToolHelperChunksFromGraph(loaded)).toEqual(['offline-ui-FFF.js']);

    // Create minimal files on disk for static JS traversal check
    for (const name of [
      'app-SHELL.js',
      'tool-pdf-AAA.js',
      'ui-workbench-BBB.js',
      'engine-pdf-CCC.js',
      'workbench-CSS.css',
      'pdf.worker-DDD.mjs',
      'qpdf-EEE.wasm',
    ]) {
      writeFileSync(path.join(assetsDir, name), 'x');
    }

    const staticJs = collectTransitiveStaticJsFiles(
      [path.join(assetsDir, 'tool-pdf-AAA.js')],
      assetsDir,
      { excludeNames: new Set(['app-SHELL.js']), graph: loaded },
    );
    expect([...staticJs].map((p) => path.basename(p)).toSorted()).toEqual([
      'tool-pdf-AAA.js',
      'ui-workbench-BBB.js',
    ]);

    const assetSizes = new Map([
      ['app-SHELL.js', 100],
      ['tool-pdf-AAA.js', 200],
      ['ui-workbench-BBB.js', 300],
      ['engine-pdf-CCC.js', 400],
      ['workbench-CSS.css', 50],
      ['pdf.worker-DDD.mjs', 500],
      ['qpdf-EEE.wasm', 600],
    ]);

    const reached = collectReachableToolAssets(['tool-pdf-AAA.js'], {
      assetsDir,
      assetSizes,
      shellEntryChunks: new Set(['app-SHELL.js']),
      graph: loaded,
    });
    expect([...reached].toSorted()).toEqual([
      'engine-pdf-CCC.js',
      'pdf.worker-DDD.mjs',
      'qpdf-EEE.wasm',
      'tool-pdf-AAA.js',
      'ui-workbench-BBB.js',
      'workbench-CSS.css',
    ]);
  });
});
