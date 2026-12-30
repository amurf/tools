import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');

// Strict permissive allowlist for runtime code per SPEC §1.4 & Issue #2
export const ALLOWED_RUNTIME_LICENSES = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'ISC',
  'MPL-2.0',
]);

// SIL Open Font License 1.1 is permitted strictly for self-hosted font asset packages (Geist/Inter)
export const ALLOWED_FONT_LICENSES = new Set(['OFL-1.1']);

// Minimal permissive/data licenses present only in dev tooling (Oxlint/Vite/browserslist)
export const ALLOWED_DEV_EXTRA_LICENSES = new Set([
  'MIT-0',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'CC-BY-4.0',
  'Python-2.0',
]);

const COPYLEFT_DENY_REGEX =
  /\b(?:A?L?GPL(?:-\d(?:\.\d)?(?:-only|-or-later)?)?|SSPL|EUPL|CPAL|OSL)\b/i;

export function normalizeLicenseField(pkgJson) {
  const raw = pkgJson.license ?? pkgJson.licenses;
  if (!raw) return 'UNKNOWN';
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw)) {
    return raw
      .map((entry) => (typeof entry === 'string' ? entry : (entry?.type ?? 'UNKNOWN')))
      .join(' OR ');
  }
  if (typeof raw === 'object' && typeof raw.type === 'string') {
    return raw.type.trim();
  }
  return 'UNKNOWN';
}

function stripOuterParens(expr) {
  let text = expr.trim();
  while (text.startsWith('(') && text.endsWith(')')) {
    let depth = 0;
    let wrapsWhole = true;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')') depth--;
      if (depth === 0 && i < text.length - 1) {
        wrapsWhole = false;
        break;
      }
    }
    if (!wrapsWhole) break;
    text = text.slice(1, -1).trim();
  }
  return text;
}

function splitTopLevel(expr, operator) {
  const parts = [];
  let depth = 0;
  let last = 0;
  const token = ` ${operator} `;
  for (let i = 0; i < expr.length; i++) {
    if (expr[i] === '(') depth++;
    else if (expr[i] === ')') depth--;
    else if (depth === 0 && expr.slice(i, i + token.length).toUpperCase() === token) {
      parts.push(expr.slice(last, i).trim());
      last = i + token.length;
      i += token.length - 1;
    }
  }
  parts.push(expr.slice(last).trim());
  return parts;
}

export function isAllowedLicenseExpression(
  expression,
  { isFontPackage = false, isDevOnly = false } = {},
) {
  const cleaned = stripOuterParens(expression);
  if (!cleaned || cleaned === 'UNKNOWN') return false;

  const orBranches = splitTopLevel(cleaned, 'OR');
  if (orBranches.length > 1) {
    return orBranches.some((branch) =>
      isAllowedLicenseExpression(branch, { isFontPackage, isDevOnly }),
    );
  }

  const andBranches = splitTopLevel(cleaned, 'AND');
  if (andBranches.length > 1) {
    return andBranches.every((branch) =>
      isAllowedLicenseExpression(branch, { isFontPackage, isDevOnly }),
    );
  }

  if (COPYLEFT_DENY_REGEX.test(cleaned)) {
    return false;
  }

  if (ALLOWED_RUNTIME_LICENSES.has(cleaned)) {
    return true;
  }

  if (isFontPackage && ALLOWED_FONT_LICENSES.has(cleaned)) {
    return true;
  }

  if (isDevOnly && ALLOWED_DEV_EXTRA_LICENSES.has(cleaned)) {
    return true;
  }

  return false;
}

export function evaluatePackageLicense(pkgName, licenseExpression, { isRuntime }) {
  const isFontPackage =
    pkgName.startsWith('@fontsource-variable/') || pkgName.startsWith('@fontsource/');
  if (COPYLEFT_DENY_REGEX.test(licenseExpression) && !/\bOR\b/i.test(licenseExpression)) {
    return { ok: false, reason: `Banned copyleft license "${licenseExpression}"` };
  }

  const allowed = isAllowedLicenseExpression(licenseExpression, {
    isFontPackage,
    isDevOnly: !isRuntime,
  });

  if (!allowed) {
    return {
      ok: false,
      reason: `Disallowed license "${licenseExpression}" (${isRuntime ? 'runtime' : 'dev'} dependency)`,
    };
  }
  return { ok: true };
}

function listWorkspaceManifestPaths() {
  const roots = [
    path.join(repoRoot, 'apps'),
    path.join(repoRoot, 'packages'),
    path.join(repoRoot, 'packages', 'engines'),
    path.join(repoRoot, 'packages', 'tools'),
  ];
  const manifests = [];
  for (const parent of roots) {
    if (!existsSync(parent)) continue;
    for (const entry of readdirSync(parent)) {
      const full = path.join(parent, entry);
      const manifest = path.join(full, 'package.json');
      if (statSync(full).isDirectory() && existsSync(manifest)) {
        manifests.push(manifest);
      }
    }
  }
  return manifests;
}

function readInstalledPackages(pnpmDir) {
  const packages = new Map();
  const depsByName = new Map();

  for (const storeEntry of readdirSync(pnpmDir)) {
    const nodeModulesDir = path.join(pnpmDir, storeEntry, 'node_modules');
    if (!existsSync(nodeModulesDir)) continue;
    for (const pkgName of readdirSync(nodeModulesDir)) {
      const entryPath = path.join(nodeModulesDir, pkgName);
      const packageDirs = pkgName.startsWith('@')
        ? readdirSync(entryPath).map((subPkg) => path.join(entryPath, subPkg))
        : [entryPath];
      for (const packageDir of packageDirs) {
        const pkgJsonPath = path.join(packageDir, 'package.json');
        if (!existsSync(pkgJsonPath)) continue;
        const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
        if (!pkgJson.name || !pkgJson.version) continue;

        const key = `${pkgJson.name}@${pkgJson.version}`;
        if (!packages.has(key)) {
          packages.set(key, {
            name: pkgJson.name,
            version: pkgJson.version,
            license: normalizeLicenseField(pkgJson),
          });
        }

        const depSet = depsByName.get(pkgJson.name) ?? new Set();
        for (const dep of [
          ...Object.keys(pkgJson.dependencies ?? {}),
          ...Object.keys(pkgJson.optionalDependencies ?? {}),
        ]) {
          depSet.add(dep);
        }
        depsByName.set(pkgJson.name, depSet);
      }
    }
  }

  return { packages, depsByName };
}

function collectRuntimePackageNames(depsByName) {
  const queue = [];
  const runtimeNames = new Set();

  for (const manifestPath of listWorkspaceManifestPaths()) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    for (const dep of [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.optionalDependencies ?? {}),
    ]) {
      if (!dep.startsWith('@tools/') && !runtimeNames.has(dep)) {
        runtimeNames.add(dep);
        queue.push(dep);
      }
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    const deps = depsByName.get(current);
    if (!deps) continue;
    for (const dep of deps) {
      if (!runtimeNames.has(dep)) {
        runtimeNames.add(dep);
        queue.push(dep);
      }
    }
  }

  return runtimeNames;
}

function collectDirectRuntimeDependencyNames() {
  const directNames = new Set();
  for (const manifestPath of listWorkspaceManifestPaths()) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    for (const dep of Object.keys(manifest.dependencies ?? {})) {
      if (!dep.startsWith('@tools/')) {
        directNames.add(dep);
      }
    }
  }
  return directNames;
}

export function checkThirdPartyNotices(noticesText, directRuntimePackages, heavyAssetFileNames) {
  const failures = [];
  for (const pkg of directRuntimePackages) {
    if (!noticesText.includes(`\`${pkg.name}\``)) {
      failures.push(`THIRD_PARTY_NOTICES.md is missing direct runtime package "${pkg.name}".`);
    } else if (!noticesText.includes(`\`${pkg.version}\``)) {
      failures.push(
        `THIRD_PARTY_NOTICES.md is out of date for "${pkg.name}" (expected version ${pkg.version}).`,
      );
    }
  }
  for (const fileName of heavyAssetFileNames) {
    if (!noticesText.includes(`\`${fileName}\``)) {
      failures.push(`THIRD_PARTY_NOTICES.md is missing heavy asset "${fileName}".`);
    }
  }
  return failures;
}

function main() {
  const pnpmDir = path.join(repoRoot, 'node_modules', '.pnpm');
  if (!existsSync(pnpmDir)) {
    console.error('node_modules/.pnpm not found. Run "pnpm install" first.');
    process.exit(1);
  }

  const { packages, depsByName } = readInstalledPackages(pnpmDir);
  const runtimeNames = collectRuntimePackageNames(depsByName);
  const directRuntimeNames = collectDirectRuntimeDependencyNames();

  const failures = [];
  const directRuntimePackages = [];
  for (const pkg of packages.values()) {
    const isRuntime = runtimeNames.has(pkg.name);
    const result = evaluatePackageLicense(pkg.name, pkg.license, { isRuntime });
    if (!result.ok) {
      failures.push(`${pkg.name}@${pkg.version}: ${result.reason}`);
    }
    if (directRuntimeNames.has(pkg.name)) {
      // Pin vue-router@4 (vue-router@5 may sit in dev graph via transitive deps)
      const isExpectedVersion = pkg.name !== 'vue-router' || pkg.version.startsWith('4.');
      if (isExpectedVersion) {
        directRuntimePackages.push(pkg);
      }
    }
  }

  const noticesPath = path.join(repoRoot, 'THIRD_PARTY_NOTICES.md');
  const heavyManifestPath = path.join(repoRoot, 'scripts', 'heavy-assets.manifest.json');
  if (!existsSync(noticesPath)) {
    failures.push('Missing THIRD_PARTY_NOTICES.md at repository root.');
  } else {
    const noticesText = readFileSync(noticesPath, 'utf8');
    const heavyAssets = existsSync(heavyManifestPath)
      ? (JSON.parse(readFileSync(heavyManifestPath, 'utf8')).assets ?? []).map((a) => a.fileName)
      : [];
    failures.push(...checkThirdPartyNotices(noticesText, directRuntimePackages, heavyAssets));
  }

  console.log(
    `Audited ${packages.size} installed packages (${runtimeNames.size} runtime, ${directRuntimePackages.length} direct in THIRD_PARTY_NOTICES.md).`,
  );

  if (failures.length > 0) {
    console.error('\nLicense gate FAILED:');
    for (const failure of failures) {
      console.error(`  - ${failure}`);
    }
    process.exit(1);
  }

  console.log('License gate PASSED (zero GPL/LGPL/AGPL dependencies).');
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  main();
}
