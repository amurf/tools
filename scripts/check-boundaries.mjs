import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');

function listToolPackageDirs() {
  const toolsRoot = path.join(repoRoot, 'packages', 'tools');
  if (!existsSync(toolsRoot)) return [];
  return readdirSync(toolsRoot)
    .map((entry) => path.join(toolsRoot, entry))
    .filter((full) => statSync(full).isDirectory() && existsSync(path.join(full, 'package.json')))
    .toSorted();
}

function checkManifest(relPath, forbiddenPatterns, errors) {
  const full = path.join(repoRoot, relPath);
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

export function verifyWorkspaceBoundaries() {
  const errors = [];

  checkManifest(
    'packages/core/package.json',
    [/^@suite\/ui$/, /^@suite\/web$/, /^@suite\/tool-/],
    errors,
  );
  checkManifest('packages/ui/package.json', [/^@suite\/web$/, /^@suite\/tool-/], errors);

  for (const toolDir of listToolPackageDirs()) {
    const relPath = path.relative(repoRoot, path.join(toolDir, 'package.json'));
    checkManifest(relPath, [/^@suite\/web$/, /^@suite\/tool-/], errors);
  }

  return errors;
}

function main() {
  const toolCount = listToolPackageDirs().length;
  const errors = verifyWorkspaceBoundaries();

  if (errors.length > 0) {
    console.error('Workspace manifest boundary gate FAILED:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `Workspace manifest boundary gate PASSED (core, ui, and ${toolCount} tool packages verified).`,
  );
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  main();
}
