import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = path.resolve(import.meta.dirname, '..');

function listPackageDirsUnder(rootDir, ...segments) {
  const parent = path.join(rootDir, ...segments);
  if (!existsSync(parent)) return [];
  return readdirSync(parent)
    .map((entry) => path.join(parent, entry))
    .filter((full) => statSync(full).isDirectory() && existsSync(path.join(full, 'package.json')))
    .toSorted();
}

function checkManifest(rootDir, relPath, forbiddenPatterns, errors) {
  const full = path.join(rootDir, relPath);
  if (!existsSync(full)) return;
  const pkg = JSON.parse(readFileSync(full, 'utf8'));
  const allDeps = [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ];
  for (const dep of allDeps) {
    for (const rx of forbiddenPatterns) {
      if (rx.test(dep)) {
        errors.push(`Workspace boundary violation in ${relPath}: forbidden dependency "${dep}"`);
      }
    }
  }
}

/**
 * @param {string} [rootDir]
 * @returns {string[]}
 */
export function verifyWorkspaceBoundaries(rootDir = defaultRepoRoot) {
  /** @type {string[]} */
  const errors = [];

  checkManifest(
    rootDir,
    'packages/core/package.json',
    [/^@suite\/ui$/, /^@suite\/web$/, /^@suite\/engine-/, /^@suite\/tool-/],
    errors,
  );
  checkManifest(
    rootDir,
    'packages/ui/package.json',
    [/^@suite\/web$/, /^@suite\/engine-/, /^@suite\/tool-/],
    errors,
  );
  checkManifest(rootDir, 'apps/web/package.json', [/^@suite\/engine-/], errors);

  for (const engineDir of listPackageDirsUnder(rootDir, 'packages', 'engines')) {
    const relPath = path.relative(rootDir, path.join(engineDir, 'package.json'));
    checkManifest(
      rootDir,
      relPath,
      [/^@suite\/ui$/, /^@suite\/web$/, /^@suite\/tool-/, /^@suite\/engine-/],
      errors,
    );
  }

  for (const toolDir of listPackageDirsUnder(rootDir, 'packages', 'tools')) {
    const relPath = path.relative(rootDir, path.join(toolDir, 'package.json'));
    checkManifest(rootDir, relPath, [/^@suite\/web$/, /^@suite\/tool-/], errors);
  }

  return errors;
}

function main() {
  const engineCount = listPackageDirsUnder(defaultRepoRoot, 'packages', 'engines').length;
  const toolCount = listPackageDirsUnder(defaultRepoRoot, 'packages', 'tools').length;
  const errors = verifyWorkspaceBoundaries(defaultRepoRoot);

  if (errors.length > 0) {
    console.error('Workspace manifest boundary gate FAILED:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `Workspace manifest boundary gate PASSED (core, ui, ${engineCount} engine, and ${toolCount} tool packages verified).`,
  );
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  main();
}
