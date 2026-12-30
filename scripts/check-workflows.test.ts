import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

const SHA_PINNED_ACTION_RE = /^[^@\s]+@[0-9a-f]{40}$/;
const USES_LINE_RE = /^\s*(?:-\s*)?uses:\s*([^\s#]+)/;
const RUN_LINE_RE = /^(\s*)(?:-\s*)?run:\s*(.*)$/;
const NPM_INSTALL_RE = /(?:^|\s)npm\s+(?:install|i)(?:\s|$)/;

function findYamlFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...findYamlFiles(fullPath));
    } else if (/\.ya?ml$/i.test(entry)) {
      results.push(fullPath);
    }
  }
  return results.toSorted();
}

function stripYamlQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function stripInlineComment(line: string): string {
  const hashIndex = line.indexOf('#');
  return hashIndex === -1 ? line : line.slice(0, hashIndex);
}

function extractRunCommands(lines: readonly string[]): string[] {
  const commands: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const match = RUN_LINE_RE.exec(rawLine);
    if (!match) continue;

    const baseIndent = (match[1] ?? '').length;
    const rhs = (match[2] ?? '').trim();

    if (/^[|>][+-]?$/.test(rhs)) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const blockLine = lines[j] ?? '';
        const blockTrimmed = blockLine.trim();
        if (!blockTrimmed) continue;
        const blockIndent = blockLine.length - blockLine.trimStart().length;
        if (blockIndent <= baseIndent) {
          i = j - 1;
          break;
        }
        if (!blockTrimmed.startsWith('#')) {
          commands.push(blockTrimmed);
        }
        if (j === lines.length - 1) {
          i = j;
        }
      }
    } else if (rhs) {
      commands.push(rhs);
    }
  }

  return commands;
}

export function auditWorkflowContent(
  content: string,
  options: Readonly<{ isWorkflow: boolean }>,
): string[] {
  const violations: string[] = [];
  const lines = content.split(/\r?\n/);

  // 1. Every external `uses:` target must be pinned to a 40-char lowercase hex commit SHA.
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const usesMatch = USES_LINE_RE.exec(rawLine);
    if (!usesMatch) continue;

    const target = stripYamlQuotes(usesMatch[1] ?? '');
    if (target.startsWith('./')) continue;
    if (!SHA_PINNED_ACTION_RE.test(target)) {
      violations.push(`Unpinned external action: ${target}`);
    }
  }

  // 2. Workflow files must declare top-level `permissions:` with `contents: read`
  //    and never grant `write-all` or `contents: write`.
  if (options.isWorkflow) {
    let foundTopLevelPermissions = false;
    let foundTopLevelContentsRead = false;

    for (let i = 0; i < lines.length; i += 1) {
      const rawLine = lines[i] ?? '';
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const withoutComment = stripInlineComment(rawLine);
      if (/\bwrite-all\b/.test(withoutComment)) {
        violations.push(`Forbidden write-all permission: ${trimmed}`);
      }
      if (/^\s*contents:\s*write\b/.test(withoutComment)) {
        violations.push(`Forbidden contents: write permission: ${trimmed}`);
      }

      const topPermsMatch = /^permissions:\s*(.*)$/.exec(withoutComment);
      if (topPermsMatch) {
        foundTopLevelPermissions = true;
        const inlineValue = (topPermsMatch[1] ?? '').trim();
        if (inlineValue === 'read-all') {
          violations.push('Top-level permissions must explicitly declare contents: read');
        }
        if (!inlineValue) {
          for (let j = i + 1; j < lines.length; j += 1) {
            const subLine = lines[j] ?? '';
            const subTrimmed = subLine.trim();
            if (!subTrimmed || subTrimmed.startsWith('#')) continue;
            if (!/^\s/.test(subLine)) break;
            if (/^\s+contents:\s*read\b/.test(stripInlineComment(subLine))) {
              foundTopLevelContentsRead = true;
            }
          }
        }
      }
    }

    if (!foundTopLevelPermissions) {
      violations.push('Missing top-level permissions: block');
    } else if (!foundTopLevelContentsRead) {
      violations.push('Top-level permissions: block must declare contents: read');
    }
  }

  // 3. Every `npm install` command inside any `run:` block must pass `--ignore-scripts`.
  for (const commandLine of extractRunCommands(lines)) {
    const cleaned = stripInlineComment(commandLine);
    for (const segment of cleaned.split(/&&|\|\||;|\|/)) {
      if (NPM_INSTALL_RE.test(segment) && !/(?:^|\s)--ignore-scripts(?:\s|$)/.test(segment)) {
        violations.push(`npm install missing --ignore-scripts: ${segment.trim()}`);
      }
    }
  }

  return violations;
}

describe('GitHub Actions workflow security gate', () => {
  it('verifies all repository workflows and composite actions satisfy SHA pinning, permissions, and --ignore-scripts rules', () => {
    const root = process.cwd();
    const workflowFiles = findYamlFiles(path.join(root, '.github/workflows'));
    const actionFiles = findYamlFiles(path.join(root, '.github/actions'));

    expect(workflowFiles.length).toBeGreaterThan(0);
    expect(actionFiles.length).toBeGreaterThan(0);

    for (const file of workflowFiles) {
      const content = readFileSync(file, 'utf8');
      expect(auditWorkflowContent(content, { isWorkflow: true }), file).toEqual([]);
    }

    for (const file of actionFiles) {
      const content = readFileSync(file, 'utf8');
      expect(auditWorkflowContent(content, { isWorkflow: false }), file).toEqual([]);
    }
  });

  it('rejects unpinned @vN action tags while accepting 40-char commit SHAs and local composite actions', () => {
    const valid = [
      'name: Valid',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  test:',
      '    steps:',
      '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7',
      '      - uses: ./.github/actions/setup-workspace',
    ].join('\n');
    expect(auditWorkflowContent(valid, { isWorkflow: true })).toEqual([]);

    const unpinned = [
      'name: Bad',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  test:',
      '    steps:',
      '      - uses: cloudflare/wrangler-action@v4',
    ].join('\n');
    expect(auditWorkflowContent(unpinned, { isWorkflow: true })).toEqual([
      'Unpinned external action: cloudflare/wrangler-action@v4',
    ]);
  });

  it('rejects missing permissions, write-all, and contents: write in workflows', () => {
    const writeAll = [
      'name: BadPerms',
      'permissions: write-all',
      'jobs:',
      '  test:',
      '    steps:',
      '      - run: echo ok',
    ].join('\n');
    const writeAllViolations = auditWorkflowContent(writeAll, { isWorkflow: true });
    expect(writeAllViolations.some((v) => v.includes('write-all'))).toBe(true);

    const contentsWrite = [
      'name: BadContentsWrite',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  deploy:',
      '    permissions:',
      '      contents: write',
      '    steps:',
      '      - run: echo ok',
    ].join('\n');
    expect(auditWorkflowContent(contentsWrite, { isWorkflow: true })).toEqual([
      'Forbidden contents: write permission: contents: write',
    ]);

    const missingPermissions = ['name: MissingPerms', 'jobs:', '  test:', '    steps: []'].join(
      '\n',
    );
    expect(auditWorkflowContent(missingPermissions, { isWorkflow: true })).toEqual([
      'Missing top-level permissions: block',
    ]);
  });

  it('rejects npm install without --ignore-scripts in single-line and multi-line run blocks', () => {
    const badSingleLine = [
      'name: BadNpm',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  deploy:',
      '    steps:',
      '      - run: npm install -g wrangler@4.0.0',
    ].join('\n');
    expect(auditWorkflowContent(badSingleLine, { isWorkflow: true })).toEqual([
      'npm install missing --ignore-scripts: npm install -g wrangler@4.0.0',
    ]);

    const badMultiLine = [
      'name: BadNpmMulti',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  deploy:',
      '    steps:',
      '      - run: |',
      '          echo "installing"',
      '          npm install -g wrangler@4.0.0',
    ].join('\n');
    expect(auditWorkflowContent(badMultiLine, { isWorkflow: true })).toEqual([
      'npm install missing --ignore-scripts: npm install -g wrangler@4.0.0',
    ]);

    const good = [
      'name: GoodNpm',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  deploy:',
      '    steps:',
      '      - run: npm install -g --ignore-scripts "wrangler@${WRANGLER_VERSION}"',
      '      - run: pnpm install --frozen-lockfile',
    ].join('\n');
    expect(auditWorkflowContent(good, { isWorkflow: true })).toEqual([]);
  });
});
