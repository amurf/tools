import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');

const FORBIDDEN_TEMPLATE_PATTERNS = [
  {
    name: 'v-html',
    regex: /\bv-html\b/,
    reason: 'v-html risks XSS and is banned across the Suite.',
  },
  {
    name: 'v-show',
    regex: /\bv-show\b/,
    reason: "v-show mutates inline style attributes, violating strict CSP style-src 'self'.",
  },
  {
    name: 'inline style attribute',
    regex: /(?:^|[\s<])(?::|v-bind:)?style\s*=/,
    reason: "Inline style/:style attributes violate strict CSP style-src 'self'.",
  },
  {
    name: 'data-testid attribute',
    regex: /(?:^|[\s<])(?::|v-bind:)?data-testid\s*=/,
    reason: 'Use accessible roles, labels, or visible text instead of data-testid attributes.',
  },
];

function kebabToCamel(name) {
  return name.replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase());
}

const SAME_NAME_VBIND_REGEX = /(?:^|[\s<]):([a-z][a-zA-Z0-9-]*)="([a-zA-Z_$][a-zA-Z0-9_$]*)"/g;

export function extractTemplateBlock(sfcSource) {
  const startMatch = /<template\b[^>]*>/i.exec(sfcSource);
  if (!startMatch) return '';
  const endIndex = sfcSource.lastIndexOf('</template>');
  if (endIndex === -1 || endIndex <= startMatch.index) return '';
  return sfcSource.slice(startMatch.index + startMatch[0].length, endIndex);
}

export function checkVueTemplateSource(sfcSource, fileLabel = 'component.vue') {
  const template = extractTemplateBlock(sfcSource);
  if (!template) return [];

  const violations = [];
  const lines = template.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of FORBIDDEN_TEMPLATE_PATTERNS) {
      if (rule.regex.test(line)) {
        violations.push(
          `${fileLabel} (template line ${i + 1}): forbidden ${rule.name} — ${rule.reason}`,
        );
      }
    }
    for (const match of line.matchAll(SAME_NAME_VBIND_REGEX)) {
      const attrName = match[1];
      const exprName = match[2];
      if (attrName && exprName && kebabToCamel(attrName) === exprName) {
        violations.push(
          `${fileLabel} (template line ${i + 1}): redundant :${attrName}="${exprName}" — use Vue 3.5 same-name shorthand :${attrName}.`,
        );
      }
    }
  }
  return violations;
}

function listVueFiles(dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...listVueFiles(full));
    } else if (entry.endsWith('.vue')) {
      files.push(full);
    }
  }
  return files;
}

function main() {
  const vueFiles = [
    ...listVueFiles(path.join(repoRoot, 'apps')),
    ...listVueFiles(path.join(repoRoot, 'packages')),
  ].toSorted((a, b) => a.localeCompare(b));

  const violations = [];
  for (const file of vueFiles) {
    const rel = path.relative(repoRoot, file);
    const source = readFileSync(file, 'utf8');
    violations.push(...checkVueTemplateSource(source, rel));
  }

  if (violations.length > 0) {
    console.error('Vue template CSP/XSS gate FAILED:');
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }

  console.log(`Vue template CSP/XSS gate PASSED (${vueFiles.length} .vue files checked).`);
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  main();
}
