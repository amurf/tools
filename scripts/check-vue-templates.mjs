import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');

export const MAX_TOOL_SFC_LINES = 520;

const FORBIDDEN_TEMPLATE_PATTERNS = [
  {
    name: 'v-html',
    regex: /\bv-html\b/,
    reason: 'v-html risks XSS and is banned across amrf/Tools.',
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

const USER_FACING_COPY_ATTRS = new Set([
  'label',
  'title',
  'description',
  'hint',
  'placeholder',
  'asset-label',
  'assetLabel',
  'summary',
  'footnote',
  'button-label',
  'buttonLabel',
  'copy-label',
  'copyLabel',
  'clear-label',
  'clearLabel',
  'status-label',
  'statusLabel',
  'action-label',
  'actionLabel',
  'aria-label',
]);

const FORBIDDEN_UI_COPY_PATTERNS = [
  { name: 'Argon2id', regex: /\bargon2(?:id)?\b/i },
  { name: 'AES-256-GCM', regex: /\baes-256-gcm\b/i },
  { name: 'QPDF', regex: /\bqpdf\b/i },
  { name: 'U2-Net-P', regex: /\bu2-?net-?p?\b/i },
  { name: 'WebCodecs', regex: /\bwebcodecs\b/i },
  { name: 'WASM / WebAssembly', regex: /\b(?:webassembly|wasm)\b/i },
  { name: 'MozJPEG', regex: /\bmozjpeg\b/i },
  { name: 'AcroForm', regex: /\bacroform\b/i },
  { name: 'Flate stream', regex: /\bflate\s+streams?\b/i },
  { name: 'Info dictionary', regex: /\binfo\s+dictionary\b/i },
  { name: 'offscreen canvas', regex: /\boffscreen\s+canvas\b/i },
  { name: 'binary-search', regex: /\bbinary[- ]search(?:es|ing)?\b/i },
  { name: 'in Worker', regex: /\bin\s+worker\b/i },
];

function extractQuotedLiterals(expr) {
  const literals = [];
  const regex = /(['"`])((?:\\.|(?!\1)[\s\S])*)\1/g;
  for (const match of expr.matchAll(regex)) {
    const raw = match[2] ?? '';
    // Strip template literal ${...} code expressions so variable names don't trigger copy checks
    literals.push(match[1] === '`' ? raw.replace(/\$\{[^}]*\}/g, ' ') : raw);
  }
  return literals;
}

function extractVisibleTextFragments(rawBetweenTags) {
  const withoutComments = rawBetweenTags.replace(/<!--[\s\S]*?-->/g, '');
  const fragments = [];
  let cursor = 0;
  for (const match of withoutComments.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
    const idx = match.index ?? 0;
    const plain = withoutComments.slice(cursor, idx);
    if (plain.trim()) fragments.push(plain);
    for (const lit of extractQuotedLiterals(match[1] ?? '')) {
      if (lit.trim()) fragments.push(lit);
    }
    cursor = idx + match[0].length;
  }
  const tail = withoutComments.slice(cursor);
  if (tail.trim()) fragments.push(tail);
  return fragments;
}

function findForbiddenUiCopy(text) {
  const hits = [];
  for (const rule of FORBIDDEN_UI_COPY_PATTERNS) {
    if (rule.regex.test(text)) hits.push(rule.name);
  }
  return hits;
}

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

function lineNumberAt(text, offset) {
  let line = 1;
  for (let i = 0; i < offset; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function parseTagAttributes(attrSource) {
  const attrs = [];
  let i = 0;
  const len = attrSource.length;
  while (i < len) {
    while (i < len && /\s/.test(attrSource[i])) i++;
    if (i >= len) break;
    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrSource[i])) i++;
    const name = attrSource.slice(nameStart, i);
    if (!name) {
      i++;
      continue;
    }
    while (i < len && /\s/.test(attrSource[i])) i++;
    let value = null;
    if (i < len && attrSource[i] === '=') {
      i++;
      while (i < len && /\s/.test(attrSource[i])) i++;
      if (i < len && (attrSource[i] === '"' || attrSource[i] === "'")) {
        const quote = attrSource[i++];
        const valStart = i;
        while (i < len && attrSource[i] !== quote) i++;
        value = attrSource.slice(valStart, i);
        if (i < len && attrSource[i] === quote) i++;
      } else {
        const valStart = i;
        while (i < len && !/[\s/>]/.test(attrSource[i])) i++;
        value = attrSource.slice(valStart, i);
      }
    }
    attrs.push({ name, value });
  }
  return attrs;
}

function scanTemplateTags(template) {
  const tags = [];
  let i = 0;
  const len = template.length;
  while (i < len) {
    const lt = template.indexOf('<', i);
    if (lt === -1) break;
    if (template.startsWith('<!--', lt)) {
      const endComment = template.indexOf('-->', lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }
    if (template[lt + 1] === '/') {
      const closeMatch = /^<\/([A-Za-z][A-Za-z0-9-]*)\s*>/.exec(template.slice(lt));
      if (closeMatch) {
        tags.push({
          type: 'close',
          tagName: closeMatch[1],
          offset: lt,
          endOffset: lt + closeMatch[0].length,
          attrs: [],
          selfClosing: false,
        });
        i = lt + closeMatch[0].length;
        continue;
      }
      i = lt + 2;
      continue;
    }
    const openMatch = /^<([A-Za-z][A-Za-z0-9-]*)(?=[\s/>])/.exec(template.slice(lt));
    if (!openMatch) {
      i = lt + 1;
      continue;
    }
    const tagName = openMatch[1];
    let j = lt + openMatch[0].length;
    let quote = null;
    while (j < len) {
      const ch = template[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) break;
    const rawInside = template.slice(lt + openMatch[0].length, j);
    const trimmedInside = rawInside.trimEnd();
    const selfClosing = trimmedInside.endsWith('/');
    const attrSource = selfClosing ? trimmedInside.slice(0, -1) : trimmedInside;
    tags.push({
      type: 'open',
      tagName,
      offset: lt,
      endOffset: j + 1,
      attrs: parseTagAttributes(attrSource),
      selfClosing,
    });
    i = j + 1;
  }
  return tags;
}

function stripBindPrefix(attrName) {
  if (attrName.startsWith('v-bind:')) return attrName.slice(7);
  if (attrName.startsWith(':')) return attrName.slice(1);
  return attrName;
}

export function checkVueTemplateSource(sfcSource, fileLabel = 'component.vue') {
  const violations = [];
  const normalizedLabel = fileLabel.replace(/\\/g, '/');
  const isToolFile = normalizedLabel.startsWith('packages/tools/');

  if (isToolFile) {
    const lineCount = sfcSource.replace(/\r?\n$/, '').split(/\r?\n/).length;
    if (lineCount > MAX_TOOL_SFC_LINES) {
      violations.push(
        `${fileLabel}: SFC has ${lineCount} lines (max ${MAX_TOOL_SFC_LINES}) — extract logic into a use*Workbench.ts composable or focused child component.`,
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

  const isSecretLockerFile = normalizedLabel.startsWith('packages/tools/secret-locker/');
  const isUiCopyCheckedFile = isToolFile || normalizedLabel.startsWith('apps/web/src/components/');
  const isPrintPreviewSheet = /(?:InvoiceLivePreview|ResumePreviewSheet)\.vue$/.test(
    path.posix.basename(normalizedLabel),
  );
  const isInspectorComponent = /(?:Inspector[^/]*|Signature.*Panel)\.vue$/i.test(
    path.posix.basename(normalizedLabel),
  );
  const OFF_GRID_SPACING_RE =
    /\b(?:(?:p|px|mb|gap|space-y)-3\.5|(?:p|py|pt|pb|mt|mb|gap|space-y)-2\.5)\b/;
  const tags = scanTemplateTags(template);
  let inspectorDepth = 0;
  const toolbarStack = [];

  if (isUiCopyCheckedFile) {
    let textCursor = 0;
    for (const tag of tags) {
      const between = template.slice(textCursor, tag.offset);
      if (between.trim()) {
        const textLine = lineNumberAt(template, textCursor);
        for (const fragment of extractVisibleTextFragments(between)) {
          for (const hit of findForbiddenUiCopy(fragment)) {
            violations.push(
              `${fileLabel} (template line ${textLine}): forbidden implementation jargon "${hit}" in UI copy — describe user outcomes in plain language (see docs/DESIGN.md).`,
            );
          }
        }
      }
      textCursor = tag.endOffset;
    }
    const trailing = template.slice(textCursor);
    if (trailing.trim()) {
      const textLine = lineNumberAt(template, textCursor);
      for (const fragment of extractVisibleTextFragments(trailing)) {
        for (const hit of findForbiddenUiCopy(fragment)) {
          violations.push(
            `${fileLabel} (template line ${textLine}): forbidden implementation jargon "${hit}" in UI copy — describe user outcomes in plain language (see docs/DESIGN.md).`,
          );
        }
      }
    }
  }

  for (const tag of tags) {
    const isInspectorTag = tag.tagName === 'InspectorPanel' || tag.tagName === 'inspector-panel';
    if (tag.type === 'close') {
      if (isInspectorTag) {
        inspectorDepth = Math.max(0, inspectorDepth - 1);
      }
      if (toolbarStack.length > 0 && toolbarStack[toolbarStack.length - 1] === tag.tagName) {
        toolbarStack.pop();
      }
      continue;
    }

    const lineNum = lineNumberAt(template, tag.offset);
    const hasToolbarRole = tag.attrs.some(
      (attr) => attr.name === 'role' && attr.value?.trim() === 'toolbar',
    );
    if (hasToolbarRole && !tag.selfClosing) {
      toolbarStack.push(tag.tagName);
    }

    const classText = tag.attrs
      .filter((attr) => stripBindPrefix(attr.name) === 'class' && attr.value !== null)
      .map((attr) => attr.value)
      .join(' ');

    if (!isPrintPreviewSheet && classText) {
      if (tag.tagName !== 'kbd' && /\btext-\[11px\]/.test(classText)) {
        violations.push(
          `${fileLabel} (template line ${lineNum}): forbidden text-[11px] on <${tag.tagName}> — use text-xs (12px floor) outside <kbd> keycaps and print-paper previews (see docs/DESIGN.md).`,
        );
      }
      const offGridMatch = OFF_GRID_SPACING_RE.exec(classText);
      if (offGridMatch) {
        violations.push(
          `${fileLabel} (template line ${lineNum}): off-grid spacing class "${offGridMatch[0]}" — use 4px-scale spacing utilities (see docs/DESIGN.md).`,
        );
      }
    }

    const isUiButton = tag.tagName === 'UiButton' || tag.tagName === 'ui-button';
    if (isUiButton && toolbarStack.length > 0) {
      const variantAttr = tag.attrs.find((attr) => stripBindPrefix(attr.name) === 'variant');
      if (
        variantAttr?.value &&
        (variantAttr.value.trim() === 'primary' || /['"`]primary['"`]/.test(variantAttr.value))
      ) {
        violations.push(
          `${fileLabel} (template line ${lineNum}): forbidden variant="primary" on <${tag.tagName}> inside role="toolbar" — use :selected instead so toolbar toggles do not compete with the primary export CTA.`,
        );
      }
    }

    if (isUiCopyCheckedFile) {
      for (const attr of tag.attrs) {
        if (attr.value === null) continue;
        const isBound = attr.name.startsWith(':') || attr.name.startsWith('v-bind:');
        const bareName = stripBindPrefix(attr.name);
        if (!USER_FACING_COPY_ATTRS.has(bareName)) continue;
        const chunks = isBound ? extractQuotedLiterals(attr.value) : [attr.value];
        for (const chunk of chunks) {
          for (const hit of findForbiddenUiCopy(chunk)) {
            violations.push(
              `${fileLabel} (template line ${lineNum}): forbidden implementation jargon "${hit}" in ${attr.name} — describe user outcomes in plain language (see docs/DESIGN.md).`,
            );
          }
        }
      }
    }

    if (isToolFile) {
      if (
        /\bsticky\b/.test(classText) &&
        (/\bbottom-0\b/.test(classText) || /-mx-4(?![\w-])/.test(classText))
      ) {
        violations.push(
          `${fileLabel} (template line ${lineNum}): forbidden manual sticky bottom action-bar wrapper — use self-framed <ActionExportBar> instead of manual sticky bottom / -mx-4 wrappers.`,
        );
      }
    }

    if (!isSecretLockerFile) {
      for (const attr of tag.attrs) {
        const bareName = stripBindPrefix(attr.name);
        if (
          (bareName === 'clear-label' || bareName === 'clearLabel') &&
          attr.value !== null &&
          /\bwipe\b/i.test(attr.value)
        ) {
          violations.push(
            `${fileLabel} (template line ${lineNum}): forbidden clear-label="Wipe" outside Secret Locker — use clear-label="Reset" on file/document Tools (reserve "Wipe" for /lock).`,
          );
        }
      }
    }

    if (isInspectorTag) {
      const hasCollapsible = tag.attrs.some((attr) => {
        const bareName = stripBindPrefix(attr.name);
        if (bareName !== 'collapsible') return false;
        if (attr.value === null) return true;
        return attr.value.trim() !== 'false';
      });
      if (!hasCollapsible) {
        violations.push(
          `${fileLabel} (template line ${lineNum}): <InspectorPanel> must include collapsible so desktop users can collapse the inspector.`,
        );
      }
      if (!tag.selfClosing) {
        inspectorDepth++;
      }
    }

    const isSegmentedTag =
      tag.tagName === 'SegmentedControl' || tag.tagName === 'segmented-control';
    if (isSegmentedTag && (inspectorDepth > 0 || isInspectorComponent)) {
      const hasCompact = tag.attrs.some((attr) => {
        const bareName = stripBindPrefix(attr.name);
        if (bareName !== 'compact') return false;
        if (attr.value === null) return true;
        const val = attr.value.trim();
        return val === '' || val === 'true';
      });
      if (hasCompact) {
        violations.push(
          `${fileLabel} (template line ${lineNum}): forbidden compact on <SegmentedControl> inside inspector — inspector segmented controls must span 100% width without compact.`,
        );
      }
    }

    const isLabeledField =
      tag.tagName === 'UiInput' ||
      tag.tagName === 'ui-input' ||
      tag.tagName === 'UiTextarea' ||
      tag.tagName === 'ui-textarea';
    if (isLabeledField) {
      const labelAttr = tag.attrs.find((attr) => stripBindPrefix(attr.name) === 'label');
      const ariaAttr = tag.attrs.find((attr) => {
        const bare = stripBindPrefix(attr.name);
        return bare === 'aria-label' || bare === 'ariaLabel';
      });
      if (labelAttr?.value && ariaAttr?.value) {
        const labelBound = labelAttr.name.startsWith(':') || labelAttr.name.startsWith('v-bind:');
        const ariaBound = ariaAttr.name.startsWith(':') || ariaAttr.name.startsWith('v-bind:');
        const ariaText = ariaBound ? ariaAttr.value : ariaAttr.value;
        const mismatch = labelBound
          ? ariaBound && !ariaText.includes(`\${${labelAttr.value.trim()}}`)
          : !ariaText.toLowerCase().includes(labelAttr.value.trim().toLowerCase());
        if (mismatch) {
          violations.push(
            `${fileLabel} (template line ${lineNum}): <${tag.tagName}> aria-label (${ariaAttr.value}) must contain the visible label (${labelAttr.value}) for WCAG 2.5.3 Label-in-Name.`,
          );
        }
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

export function checkShellCssSources(rootDir = repoRoot) {
  const appCssPath = path.join(rootDir, 'apps', 'web', 'src', 'styles', 'app.css');
  const pagesDir = path.join(rootDir, 'apps', 'web', 'src', 'pages');
  if (!existsSync(appCssPath) || !existsSync(pagesDir)) {
    return [];
  }

  const violations = [];
  const cssSource = readFileSync(appCssPath, 'utf8');
  const stylesDir = path.dirname(appCssPath);
  const resolvedSources = new Set();

  for (const match of cssSource.matchAll(/@source\s+["']([^"']+)["']\s*;/g)) {
    const rawTarget = match[1];
    const resolved = path.resolve(stylesDir, rawTarget);
    resolvedSources.add(resolved);
    if (!existsSync(resolved)) {
      violations.push(
        `apps/web/src/styles/app.css: @source "${rawTarget}" points to a missing file.`,
      );
    }
  }

  for (const entry of readdirSync(pagesDir).toSorted()) {
    if (!entry.endsWith('.vue')) continue;
    const full = path.join(pagesDir, entry);
    if (!resolvedSources.has(full)) {
      violations.push(
        `apps/web/src/styles/app.css: missing @source "../pages/${entry}"; — Tailwind utilities used in ${entry} will be silently omitted from built Shell CSS.`,
      );
    }
  }

  const workbenchCssPath = path.join(rootDir, 'packages', 'ui', 'src', 'styles', 'workbench.css');
  const webComponentsDir = path.join(rootDir, 'apps', 'web', 'src', 'components');
  if (existsSync(workbenchCssPath) && existsSync(webComponentsDir)) {
    const wbCss = readFileSync(workbenchCssPath, 'utf8');
    const wbDir = path.dirname(workbenchCssPath);
    const wbSources = new Set();
    for (const match of wbCss.matchAll(/@source\s+["']([^"']+)["']\s*;/g)) {
      const resolved = path.resolve(wbDir, match[1]);
      wbSources.add(resolved);
      if (!existsSync(resolved)) {
        violations.push(
          `packages/ui/src/styles/workbench.css: @source "${match[1]}" points to a missing path.`,
        );
      }
    }
    if (!wbSources.has(webComponentsDir)) {
      violations.push(
        'packages/ui/src/styles/workbench.css: missing @source "../../../../apps/web/src/components"; — Tailwind utilities in lazy Shell secondary components will be omitted.',
      );
    }
  }

  return violations;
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
  violations.push(...checkShellCssSources(repoRoot));

  if (violations.length > 0) {
    console.error('Vue template CSP/XSS gate FAILED:');
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }

  console.log(
    `Vue template CSP/XSS gate PASSED (${vueFiles.length} .vue files + Shell @source coverage checked).`,
  );
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  main();
}
