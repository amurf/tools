import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');

export const MAX_TOOL_SFC_LINES = 520;

/**
 * Grandfathered line ceilings for pre-Wave-#47 tool workbenches so they cannot grow
 * while all new and modularized tool SFCs stay within MAX_TOOL_SFC_LINES.
 */
const LEGACY_TOOL_SFC_LINE_CAPS = {
  'packages/tools/tool-image-compress/src/CompressWorkbench.vue': 805,
  'packages/tools/tool-secret-locker/src/LockWorkbench.vue': 891,
  'packages/tools/tool-pdf/src/PdfWorkbench.vue': 1201,
  'packages/tools/tool-image-edit/src/EditWorkbench.vue': 1321,
};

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
const NATIVE_VMODEL_TAG_REGEX =
  /<(input|textarea|select)\b[^>]*\bv-model(?:[:.][a-zA-Z0-9_-]+)?(?:\s*=|[\s/>])/gis;

export function extractTemplateBlock(sfcSource) {
  const startMatch = /<template\b[^>]*>/i.exec(sfcSource);
  if (!startMatch) return '';
  const endIndex = sfcSource.lastIndexOf('</template>');
  if (endIndex === -1 || endIndex <= startMatch.index) return '';
  return sfcSource.slice(startMatch.index + startMatch[0].length, endIndex);
}

function lineNumberAt(text, offset) {
  let line = 1;
  for (let i = 0; i < offset; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

export function checkVueTemplateSource(sfcSource, fileLabel = 'component.vue') {
  const violations = [];
  const normalizedLabel = fileLabel.replace(/\\/g, '/');

  if (normalizedLabel.startsWith('packages/tools/')) {
    const lineCount = sfcSource.replace(/\r?\n$/, '').split(/\r?\n/).length;
    const cap = LEGACY_TOOL_SFC_LINE_CAPS[normalizedLabel] ?? MAX_TOOL_SFC_LINES;
    if (lineCount > cap) {
      violations.push(
        `${fileLabel}: SFC has ${lineCount} lines (max ${cap}) — extract logic into a use*Workbench.ts composable or focused child component.`,
      );
    }
  }

  const template = extractTemplateBlock(sfcSource);
  if (!template) return violations;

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

  for (const match of template.matchAll(NATIVE_VMODEL_TAG_REGEX)) {
    const tag = match[1].toLowerCase();
    const lineNum = lineNumberAt(template, match.index ?? 0);
    violations.push(
      `${fileLabel} (template line ${lineNum}): forbidden native <${tag} v-model> — hoists Vue's vModel* helper into root Shell app.js; use :value + @input/@change or a @suite/ui control.`,
    );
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
