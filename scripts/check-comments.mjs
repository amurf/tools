import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { parse as parseSfc } from 'vue/compiler-sfc';

const repoRoot = path.resolve(import.meta.dirname, '..');

export const DEFAULT_RATCHET_FILENAME = '.comment-ratchet.json';

const VUE_TEMPLATE_COMMENT_NODE_TYPE = 3;
const VUE_TEMPLATE_INTERPOLATION_NODE_TYPE = 5;
const VUE_TEMPLATE_DIRECTIVE_NODE_TYPE = 7;

const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.vite',
  '.cache',
  '.scratch',
  '.worktrees',
  '.pnpm-store',
  '.vite-hooks',
  'playwright-report',
  'test-results',
]);

const COVERED_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|css)$/;

const GENERATED_DIRECTIVE_RE = /^(?:\/\/|\/\*|<!--)\s*@generated\b/;

const EXEMPT_DIRECTIVE_PATTERNS = [
  /^\/\/\/\s*<reference\b/i,
  /^\/\*\s*@vite-ignore\s*\*\/$/,
  /^\/\*\s*[@#]__(?:PURE|NO_SIDE_EFFECTS)__\s*\*\/$/,
  /^(?:\/\/|\/\*)\s*@vitest-environment\b/,
  GENERATED_DIRECTIVE_RE,
  /^(?:\/\/|\/\*|<!--)\s*SPDX-License-Identifier:/i,
  /^(?:\/\/|\/\*)\s*(?:oxlint|eslint|prettier)-(?:disable|enable|ignore)\b/,
  /^(?:\/\/|\/\*)\s*@ts-(?:expect-error|ignore|nocheck|check)\b/,
  /^(?:\/\/|\/\*)\s*v8\s+ignore\b/,
  /^<!--\s*(?:oxlint|eslint|prettier)-(?:disable|enable|ignore)\b/,
];

export function isExemptDirective(rawText, offset = 0) {
  const trimmed = rawText.trim();
  if (offset === 0 && trimmed.startsWith('#!')) return true;
  return EXEMPT_DIRECTIVE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function getLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}

function makeExtractedComment(lineStarts, start, end, raw) {
  return {
    start,
    end,
    line: offsetToLine(lineStarts, start),
    endLine: offsetToLine(lineStarts, Math.max(start, end - 1)),
    raw,
    exempt: isExemptDirective(raw, start),
  };
}

function countTotalProse(byFile) {
  let total = 0;
  for (const entry of byFile.values()) total += entry.count;
  return total;
}

function scriptKindForFile(fileName) {
  if (fileName.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (fileName.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (fileName.endsWith('.js') || fileName.endsWith('.mjs') || fileName.endsWith('.cjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

export function extractJsTsComments(source, fileName = 'file.ts') {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKindForFile(fileName),
  );

  const literalRanges = [];
  function visit(node) {
    switch (node.kind) {
      case ts.SyntaxKind.StringLiteral:
      case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
      case ts.SyntaxKind.TemplateHead:
      case ts.SyntaxKind.TemplateMiddle:
      case ts.SyntaxKind.TemplateTail:
      case ts.SyntaxKind.RegularExpressionLiteral:
      case ts.SyntaxKind.JsxText:
        literalRanges.push([node.getStart(sf), node.getEnd()]);
        return;
      default:
        ts.forEachChild(node, visit);
    }
  }
  visit(sf);
  literalRanges.sort((a, b) => a[0] - b[0]);

  const comments = [];
  let litIdx = 0;
  let i = 0;
  const len = source.length;

  if (source.startsWith('#!')) {
    const nl = source.indexOf('\n');
    const end = nl === -1 ? len : nl;
    comments.push({ start: 0, end, raw: source.slice(0, end) });
    i = end;
  }

  while (i < len) {
    while (litIdx < literalRanges.length && literalRanges[litIdx][1] <= i) litIdx += 1;
    if (litIdx < literalRanges.length && i >= literalRanges[litIdx][0]) {
      i = literalRanges[litIdx][1];
      continue;
    }
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      const start = i;
      let end = source.indexOf('\n', i + 2);
      if (end === -1) end = len;
      if (end > start && source[end - 1] === '\r') end -= 1;
      comments.push({ start, end, raw: source.slice(start, end) });
      i = end;
      continue;
    }
    if (ch === '/' && next === '*') {
      const start = i;
      const close = source.indexOf('*/', i + 2);
      const end = close === -1 ? len : close + 2;
      comments.push({ start, end, raw: source.slice(start, end) });
      i = end;
      continue;
    }
    i += 1;
  }

  const lineStarts = getLineStarts(source);
  return comments.map((comment) =>
    makeExtractedComment(lineStarts, comment.start, comment.end, comment.raw),
  );
}

export function extractCssComments(source) {
  const comments = [];
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < len) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (
      (ch === 'u' || ch === 'U') &&
      (i === 0 || !/[A-Za-z0-9_-]/.test(source[i - 1])) &&
      source.slice(i, i + 4).toLowerCase() === 'url('
    ) {
      let j = i + 4;
      while (j < len && /\s/.test(source[j])) j += 1;
      if (j < len && source[j] !== '"' && source[j] !== "'") {
        while (j < len && source[j] !== ')') {
          if (source[j] === '\\') {
            j += 2;
            continue;
          }
          j += 1;
        }
        i = j < len ? j + 1 : len;
        continue;
      }
    }
    if (ch === '/' && source[i + 1] === '*') {
      const start = i;
      const close = source.indexOf('*/', i + 2);
      const end = close === -1 ? len : close + 2;
      comments.push({ start, end, raw: source.slice(start, end) });
      i = end;
      continue;
    }
    i += 1;
  }

  const lineStarts = getLineStarts(source);
  return comments.map((comment) =>
    makeExtractedComment(lineStarts, comment.start, comment.end, comment.raw),
  );
}

function collectSfcBlockOuterRanges(source, descriptor) {
  const ranges = [];
  const blocks = [
    descriptor.template,
    descriptor.script,
    descriptor.scriptSetup,
    ...descriptor.styles,
    ...descriptor.customBlocks,
  ].filter(Boolean);

  for (const block of blocks) {
    const tagStart = source.lastIndexOf('<', block.loc.start.offset);
    const closeTag = `</${block.type}>`;
    const closeIdx = source.indexOf(closeTag, block.loc.end.offset);
    const start = tagStart === -1 ? block.loc.start.offset : tagStart;
    const end = closeIdx === -1 ? block.loc.end.offset : closeIdx + closeTag.length;
    ranges.push([start, end]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  return ranges;
}

export function extractVueComments(source, fileName = 'component.vue') {
  const { descriptor } = parseSfc(source, { filename: fileName });
  const lineStarts = getLineStarts(source);
  const results = [];

  const outerRanges = collectSfcBlockOuterRanges(source, descriptor);
  let rangeIdx = 0;
  let pos = 0;
  while (pos < source.length) {
    while (rangeIdx < outerRanges.length && outerRanges[rangeIdx][1] <= pos) rangeIdx += 1;
    if (rangeIdx < outerRanges.length && pos >= outerRanges[rangeIdx][0]) {
      pos = outerRanges[rangeIdx][1];
      continue;
    }
    if (source.startsWith('<!--', pos)) {
      const close = source.indexOf('-->', pos + 4);
      const end = close === -1 ? source.length : close + 3;
      results.push(makeExtractedComment(lineStarts, pos, end, source.slice(pos, end)));
      pos = end;
      continue;
    }
    pos += 1;
  }

  for (const block of [descriptor.script, descriptor.scriptSetup]) {
    if (!block) continue;
    const baseOffset = block.loc.start.offset;
    const ext = block.lang === 'ts' || block.lang === 'tsx' ? `.${block.lang}` : '.js';
    for (const comment of extractJsTsComments(block.content, `${fileName}${ext}`)) {
      results.push(
        makeExtractedComment(
          lineStarts,
          baseOffset + comment.start,
          baseOffset + comment.end,
          comment.raw,
        ),
      );
    }
  }

  if (descriptor.template?.ast) {
    function scanExpressionNode(expNode) {
      if (
        !expNode ||
        typeof expNode.content !== 'string' ||
        !expNode.loc ||
        typeof expNode.loc.start?.offset !== 'number'
      ) {
        return;
      }
      const rawSlice = source.slice(expNode.loc.start.offset, expNode.loc.end.offset);
      const innerIdx = rawSlice.indexOf(expNode.content);
      const baseOffset = expNode.loc.start.offset + (innerIdx >= 0 ? innerIdx : 0);
      for (const comment of extractJsTsComments(expNode.content, `${fileName}.expr.ts`)) {
        results.push(
          makeExtractedComment(
            lineStarts,
            baseOffset + comment.start,
            baseOffset + comment.end,
            comment.raw,
          ),
        );
      }
    }

    function walkTemplate(node) {
      if (!node || typeof node !== 'object') return;
      if (node.type === VUE_TEMPLATE_COMMENT_NODE_TYPE) {
        const start = node.loc.start.offset;
        const end = node.loc.end.offset;
        results.push(makeExtractedComment(lineStarts, start, end, source.slice(start, end)));
      } else if (node.type === VUE_TEMPLATE_INTERPOLATION_NODE_TYPE) {
        scanExpressionNode(node.content);
      }
      if (Array.isArray(node.props)) {
        for (const prop of node.props) {
          if (prop?.type === VUE_TEMPLATE_DIRECTIVE_NODE_TYPE) {
            scanExpressionNode(prop.exp);
          }
        }
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) walkTemplate(child);
      }
      if (Array.isArray(node.branches)) {
        for (const branch of node.branches) walkTemplate(branch);
      }
    }
    walkTemplate(descriptor.template.ast);
  }

  for (const style of descriptor.styles) {
    const baseOffset = style.loc.start.offset;
    for (const comment of extractCssComments(style.content)) {
      results.push(
        makeExtractedComment(
          lineStarts,
          baseOffset + comment.start,
          baseOffset + comment.end,
          comment.raw,
        ),
      );
    }
  }

  results.sort((a, b) => a.start - b.start);
  return results;
}

export function extractProseComments(source, fileName) {
  let allComments;
  if (fileName.endsWith('.vue')) allComments = extractVueComments(source, fileName);
  else if (fileName.endsWith('.css')) allComments = extractCssComments(source);
  else allComments = extractJsTsComments(source, fileName);

  const isGeneratedFile = allComments.some(
    (comment) => comment.line <= 10 && GENERATED_DIRECTIVE_RE.test(comment.raw.trim()),
  );
  if (isGeneratedFile) return [];

  return allComments.filter((comment) => !comment.exempt);
}

export function listCoveredFiles(rootDir = repoRoot) {
  const results = [];
  function walk(dir) {
    for (const entry of readdirSync(dir)) {
      if (IGNORED_DIRS.has(entry)) continue;
      const full = path.join(dir, entry);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        walk(full);
      } else if (stat.isFile() && COVERED_EXT_RE.test(entry)) {
        results.push(path.relative(rootDir, full).replace(/\\/g, '/'));
      }
    }
  }
  walk(rootDir);
  results.sort((a, b) => a.localeCompare(b));
  return results;
}

export function scanProseComments(rootDir = repoRoot) {
  const files = listCoveredFiles(rootDir);
  const byFile = new Map();
  for (const relPath of files) {
    const source = readFileSync(path.join(rootDir, relPath), 'utf8');
    const prose = extractProseComments(source, relPath);
    if (prose.length > 0) {
      byFile.set(relPath, {
        count: prose.length,
        lines: prose.map((comment) => comment.line),
      });
    }
  }
  return { checkedFileCount: files.length, byFile };
}

export function evaluateCommentRatchet(actualByFile, ratchet) {
  const regressions = [];
  const slack = [];
  const invalid = [];

  for (const [filePath, allowed] of Object.entries(ratchet)) {
    if (!Number.isInteger(allowed) || allowed <= 0) {
      invalid.push(
        `${filePath}: invalid ratchet count ${JSON.stringify(allowed)} (must be a positive integer; omit 0-count files).`,
      );
      continue;
    }
    const actual = actualByFile.get(filePath);
    if (!actual) {
      slack.push(
        `${filePath}: actual 0 < allowed ${allowed} — remove this entry from ${DEFAULT_RATCHET_FILENAME}.`,
      );
    } else if (actual.count < allowed) {
      slack.push(
        `${filePath}: actual ${actual.count} < allowed ${allowed} — lower this entry in ${DEFAULT_RATCHET_FILENAME} to ${actual.count}.`,
      );
    } else if (actual.count > allowed) {
      regressions.push(
        `${filePath} (lines ${actual.lines.join(', ')}): actual ${actual.count} > allowed ${allowed}.`,
      );
    }
  }

  for (const [filePath, actual] of actualByFile.entries()) {
    if (!Object.hasOwn(ratchet, filePath)) {
      regressions.push(
        `${filePath} (lines ${actual.lines.join(', ')}): actual ${actual.count} > allowed 0 (unlisted file).`,
      );
    }
  }

  return {
    ok: regressions.length === 0 && slack.length === 0 && invalid.length === 0,
    regressions,
    slack,
    invalid,
  };
}

export function serializeRatchet(actualByFile) {
  const sorted = Object.fromEntries(
    [...actualByFile.entries()]
      .filter(([, entry]) => entry.count > 0)
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([filePath, entry]) => [filePath, entry.count]),
  );
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

function main() {
  const update = process.argv.includes('--update');
  const ratchetPath = path.join(repoRoot, DEFAULT_RATCHET_FILENAME);
  const { checkedFileCount, byFile } = scanProseComments(repoRoot);
  const totalProse = countTotalProse(byFile);

  if (update) {
    writeFileSync(ratchetPath, serializeRatchet(byFile), 'utf8');
    console.log(
      `Updated ${DEFAULT_RATCHET_FILENAME} (${byFile.size} ratcheted files, ${totalProse} prose comments across ${checkedFileCount} checked files).`,
    );
    return;
  }

  if (!existsSync(ratchetPath)) {
    console.error(
      `Comment ratchet gate FAILED: missing ${DEFAULT_RATCHET_FILENAME}. Run "node scripts/check-comments.mjs --update" to seed it.`,
    );
    process.exit(1);
  }

  const ratchet = JSON.parse(readFileSync(ratchetPath, 'utf8'));
  const result = evaluateCommentRatchet(byFile, ratchet);
  if (!result.ok) {
    console.error('Comment ratchet gate FAILED:');
    for (const msg of result.invalid) console.error(`  [invalid]    ${msg}`);
    for (const msg of result.regressions) console.error(`  [regression] ${msg}`);
    for (const msg of result.slack) console.error(`  [slack]      ${msg}`);
    process.exit(1);
  }

  console.log(
    `Comment ratchet gate PASSED (${checkedFileCount} files checked; ${byFile.size} ratcheted files, ${totalProse} prose comments remaining).`,
  );
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  main();
}
