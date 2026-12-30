import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOL_PACKAGE_NAME_RE } from './workspace-packages.mjs';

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
 * Ensures packages/ui/src/styles/tokens.css stays restricted to design tokens,
 * base element resets, and shared `.ui-*` Shell primitives (no page-specific CSS).
 *
 * @param {string} [rootDir]
 * @returns {string[]}
 */
export function verifyTokensCssScope(rootDir = defaultRepoRoot) {
  const relPath = 'packages/ui/src/styles/tokens.css';
  const fullPath = path.join(rootDir, relPath);
  if (!existsSync(fullPath)) return [];

  const source = readFileSync(fullPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  /** @type {string[]} */
  const errors = [];
  /** @type {Array<'rule' | 'media' | 'ignored'>} */
  const blockStack = [];
  let prelude = '';

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') {
      const trimmed = prelude.trim();
      prelude = '';
      const insideIgnored = blockStack.includes('ignored');
      if (insideIgnored) {
        blockStack.push('ignored');
      } else if (/^@(?:theme|layer\s+base)\b/i.test(trimmed)) {
        blockStack.push('ignored');
      } else if (/^@(?:media|supports|container)\b/i.test(trimmed)) {
        blockStack.push('media');
      } else {
        for (const match of trimmed.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
          const className = match[1];
          if (className && !className.startsWith('ui-')) {
            errors.push(
              `Scope violation in ${relPath}: class selector ".${className}" must use the ".ui-" prefix. Keep page-specific CSS out of @tools/ui tokens.`,
            );
          }
        }
        blockStack.push('rule');
      }
    } else if (ch === '}') {
      prelude = '';
      blockStack.pop();
    } else if (ch === ';') {
      prelude = '';
    } else if (blockStack.length === 0 || blockStack[blockStack.length - 1] === 'media') {
      prelude += ch;
    }
  }

  return errors;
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
    [/^@tools\/ui$/, /^@tools\/web$/, /^@tools\/engine-/, TOOL_PACKAGE_NAME_RE],
    errors,
  );
  checkManifest(
    rootDir,
    'packages/ui/package.json',
    [/^@tools\/web$/, /^@tools\/engine-/, TOOL_PACKAGE_NAME_RE],
    errors,
  );
  checkManifest(rootDir, 'apps/web/package.json', [/^@tools\/engine-/], errors);

  for (const engineDir of listPackageDirsUnder(rootDir, 'packages', 'engines')) {
    const relPath = path.relative(rootDir, path.join(engineDir, 'package.json'));
    checkManifest(
      rootDir,
      relPath,
      [/^@tools\/ui$/, /^@tools\/web$/, TOOL_PACKAGE_NAME_RE, /^@tools\/engine-/],
      errors,
    );
  }

  for (const toolDir of listPackageDirsUnder(rootDir, 'packages', 'tools')) {
    const relPath = path.relative(rootDir, path.join(toolDir, 'package.json'));
    checkManifest(rootDir, relPath, [/^@tools\/web$/, TOOL_PACKAGE_NAME_RE], errors);
  }

  errors.push(...verifyTokensCssScope(rootDir));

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
