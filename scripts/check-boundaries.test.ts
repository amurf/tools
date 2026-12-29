import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { verifyTokensCssScope, verifyWorkspaceBoundaries } from './check-boundaries.mjs';

const tempDirs: string[] = [];

function createFixtureRepo(manifests: Record<string, Record<string, unknown>>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'suite-boundaries-'));
  tempDirs.push(dir);
  for (const [relPath, json] of Object.entries(manifests)) {
    const full = path.join(dir, relPath);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, JSON.stringify(json, null, 2));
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

describe('verifyWorkspaceBoundaries', () => {
  it('passes for the current repository manifests', () => {
    expect(verifyWorkspaceBoundaries()).toEqual([]);
  });

  it('forbids @suite/engine-* in core, ui, apps/web, and sibling engines, while allowing tools to depend on engines', () => {
    const root = createFixtureRepo({
      'packages/core/package.json': { dependencies: { '@suite/engine-pdf': 'workspace:*' } },
      'packages/ui/package.json': { dependencies: { '@suite/engine-image': 'workspace:*' } },
      'apps/web/package.json': { dependencies: { '@suite/engine-pdf': 'workspace:*' } },
      'packages/engines/engine-pdf/package.json': {
        dependencies: {
          '@suite/core': 'workspace:*',
          '@suite/ui': 'workspace:*',
          '@suite/tool-pdf': 'workspace:*',
          '@suite/engine-image': 'workspace:*',
          '@suite/web': 'workspace:*',
        },
      },
      'packages/tools/tool-pdf/package.json': {
        dependencies: {
          '@suite/core': 'workspace:*',
          '@suite/ui': 'workspace:*',
          '@suite/engine-pdf': 'workspace:*',
        },
      },
    });

    const errors = verifyWorkspaceBoundaries(root);
    expect(errors).toHaveLength(7);
    expect(errors.some((e) => e.includes('packages/core/package.json'))).toBe(true);
    expect(errors.some((e) => e.includes('packages/ui/package.json'))).toBe(true);
    expect(errors.some((e) => e.includes('apps/web/package.json'))).toBe(true);
    expect(
      errors.filter((e) => e.includes('packages/engines/engine-pdf/package.json')),
    ).toHaveLength(4);
    expect(errors.some((e) => e.includes('packages/tools/tool-pdf/package.json'))).toBe(false);
  });

  it('rejects non-.suite-* class selectors added to packages/ui/src/styles/tokens.css', () => {
    expect(verifyTokensCssScope()).toEqual([]);

    const root = createFixtureRepo({});
    const tokensPath = path.join(root, 'packages/ui/src/styles/tokens.css');
    mkdirSync(path.dirname(tokensPath), { recursive: true });
    writeFileSync(
      tokensPath,
      `:root { --suite-ink: #09090b; }
@theme { --color-ink: var(--suite-ink); }
@layer base { .ignored-base-check { color: inherit; } }
.suite-btn-primary { min-height: 44px; }
.si-s:focus-within { border-color: var(--suite-ink); }
@media (min-width: 48rem) {
  .suite-btn-primary { min-height: 2rem; }
  .page-only-row { min-height: 2rem; }
}`,
    );

    const errors = verifyTokensCssScope(root);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('.si-s');
    expect(errors[1]).toContain('.page-only-row');
  });
});
