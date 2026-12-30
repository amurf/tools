/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  DIAGNOSTIC_ERROR_MESSAGES,
  buildDiagnosticsReport,
  buildGitHubIssueUrl,
  formatDiagnosticsMarkdown,
  toFileSizeBucket,
  type DiagnosticsInput,
  type DiagnosticsReport,
} from './diagnostics.ts';
import { TOOLS_ORIGIN } from './tools.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

function collectSourceFiles(rootDir: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (/\.(?:ts|vue)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
        out.push(fullPath);
      }
    }
  };
  walk(rootDir);
  return out;
}

describe('closed-catalogue diagnostics', () => {
  it('serializes all 11 allowlisted fields using the closed error-code message catalogue', () => {
    const report = buildDiagnosticsReport(
      {
        toolsVersion: '1.0.0',
        toolId: 'compress',
        errorCode: 'WASM_LOAD_FAILED',
        browser: 'Safari 18.4',
        os: 'iOS 18.4',
        viewport: '390x844',
        isOffline: true,
        isPWA: false,
        fileMime: 'image/jpeg',
        fileSizeBytes: 15 * 1024 * 1024,
      },
      {
        userAgent: '',
        onLine: true,
        innerWidth: 1280,
        innerHeight: 800,
        isStandalone: false,
      },
    );

    const markdown = formatDiagnosticsMarkdown(report);

    expect(markdown).toBe(
      [
        '- toolsVersion: 1.0.0',
        '- toolId: compress',
        '- errorCode: WASM_LOAD_FAILED',
        `- message: ${DIAGNOSTIC_ERROR_MESSAGES.WASM_LOAD_FAILED}`,
        '- browser: Safari 18.4',
        '- os: iOS 18.4',
        '- viewport: 390x844',
        '- isOffline: true',
        '- isPWA: false',
        '- fileMime: image/jpeg',
        '- fileSizeBucket: 10-25 MB',
      ].join('\n'),
    );
  });

  it('ignores untrusted runtime message fields, unknown properties, and unrecognized codes safely', () => {
    const untrustedPayload: DiagnosticsInput & Record<string, unknown> = {
      toolId: 'lock',
      errorCode: 'CRYPTO_FAILED',
      fileMime: 'application/pdf; name=secret-tax-return.pdf',
      stack: 'Error: boom\n at secretFunction (/Users/alice/private.ts:10:2)',
      filename: 'my-passport-scan.pdf',
      fileName: 'my-passport-scan.pdf',
      fragment: '#my-secret-key-fragment',
      exif: 'Apple iPhone 16 Pro GPS 37.7749,-122.4194',
      passphrase: 'correct-horse-battery-staple',
      rawBytes: 'super-secret-contents',
    };
    Reflect.set(
      untrustedPayload,
      'message',
      `Failed on /Users/alice/secret-tax-return.pdf at ${TOOLS_ORIGIN}/lock#TopSecretFragmentPayload9999 with GPS 37°46'29"N\n    at decryptEnvelope (/app/src/crypto.ts:42:11)`,
    );

    const report = buildDiagnosticsReport(untrustedPayload, {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_2) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
      onLine: true,
      innerWidth: 1440,
      innerHeight: 900,
      isStandalone: false,
    });

    const markdown = formatDiagnosticsMarkdown(report);
    const issueUrl = buildGitHubIssueUrl(report);

    expect(Object.keys(report)).toEqual([
      'toolsVersion',
      'toolId',
      'errorCode',
      'message',
      'browser',
      'os',
      'viewport',
      'isOffline',
      'isPWA',
      'fileMime',
      'fileSizeBucket',
    ]);
    expect(report.message).toBe(DIAGNOSTIC_ERROR_MESSAGES.CRYPTO_FAILED);

    for (const leaked of [
      'secret-tax-return.pdf',
      'TopSecretFragmentPayload9999',
      'decryptEnvelope',
      'secretFunction',
      'my-passport-scan.pdf',
      'my-secret-key-fragment',
      '37.7749',
      '37°46',
      'correct-horse-battery-staple',
      'super-secret-contents',
    ]) {
      expect(markdown).not.toContain(leaked);
      expect(decodeURIComponent(issueUrl)).not.toContain(leaked);
    }

    expect(report.fileMime).toBe('application/pdf');
    expect(report.browser).toBe('Safari 18.2');
    expect(report.os).toBe('macOS 15.2');
    expect(issueUrl).toContain('https://github.com/amurf/tools/issues/new?');
    const params = new URL(issueUrl).searchParams;
    expect(params.get('template')).toBe('bug_report.yml');
    expect(params.get('title')).toBe('[lock] CRYPTO_FAILED');
    expect(params.get('diagnostics')).toBe(markdown);

    // Unrecognized errorCode falls back to a fixed generic static string
    const unknownReport = buildDiagnosticsReport({
      toolId: 'pdf',
      errorCode: 'UNREGISTERED_CUSTOM_CODE',
    });
    expect(unknownReport.errorCode).toBe('UNREGISTERED_CUSTOM_CODE');
    expect(unknownReport.message).toBe('An unexpected local error occurred.');

    // Tampering with DiagnosticsReport.message before format/URL export still resolves from catalogue
    const tamperedReport: DiagnosticsReport = {
      ...report,
      message: 'Quarterly Payroll 2026.pdf leaked directly',
    };
    expect(formatDiagnosticsMarkdown(tamperedReport)).not.toContain('Quarterly Payroll');
    expect(decodeURIComponent(buildGitHubIssueUrl(tamperedReport))).not.toContain(
      'Quarterly Payroll',
    );
  });

  it('registers every static errorCode wired to DiagnosticsBanner across apps/web and packages/tools', () => {
    const files = [
      ...collectSourceFiles(path.join(REPO_ROOT, 'apps/web/src')),
      ...collectSourceFiles(path.join(REPO_ROOT, 'packages/tools')),
      ...collectSourceFiles(path.join(REPO_ROOT, 'packages/ui/src')),
      ...collectSourceFiles(path.join(REPO_ROOT, 'packages/engines')),
      ...collectSourceFiles(path.join(REPO_ROOT, 'packages/core/src')),
    ];

    const discovered = new Map<string, string[]>();
    const record = (code: string, file: string): void => {
      const rel = path.relative(REPO_ROOT, file);
      const list = discovered.get(code) ?? [];
      if (!list.includes(rel)) list.push(rel);
      discovered.set(code, list);
    };

    for (const file of files) {
      const src = readFileSync(file, 'utf8');

      // 1. Exported *ErrorCode union types
      for (const match of src.matchAll(/export type \w*ErrorCode\w*\s*=([\s\S]*?);/g)) {
        for (const lit of (match[1] ?? '').matchAll(/['"]([A-Z][A-Z0-9_]+)['"]/g)) {
          if (lit[1]) record(lit[1], file);
        }
      }

      // 2. Inline code unions on Error subclasses (e.g. VideoFrameError)
      for (const match of src.matchAll(
        /class \w+Error extends Error[\s\S]{0,240}?readonly code:\s*([^;]+);/g,
      )) {
        for (const lit of (match[1] ?? '').matchAll(/['"]([A-Z][A-Z0-9_]+)['"]/g)) {
          if (lit[1]) record(lit[1], file);
        }
      }

      // 3. Static errorCode literals in DiagnosticsBanner props, assignments, refs, and reportError calls
      for (const match of src.matchAll(
        /(?:errorCode(?:\.value)?\s*(?:=|:|\|\|)\s*[^\n;]{0,120}|reportError\(\s*['"][A-Z][A-Z0-9_]+['"])/g,
      )) {
        for (const lit of match[0].matchAll(/['"]([A-Z][A-Z0-9_]{2,})['"]/g)) {
          if (lit[1]) record(lit[1], file);
        }
      }

      // 4. Fallback codes passed to secret-locker / tool error handlers (e.g. CRYPTO_*_FAILED)
      for (const match of src.matchAll(/['"](CRYPTO_[A-Z0-9_]+)['"]/g)) {
        if (match[1]) record(match[1], file);
      }
    }

    const missing: string[] = [];
    for (const [code, sources] of discovered.entries()) {
      if (!Object.hasOwn(DIAGNOSTIC_ERROR_MESSAGES, code)) {
        missing.push(`${code} (from ${sources.join(', ')})`);
      }
    }
    expect(missing).toEqual([]);

    // Ensure catalogue strings remain free of forbidden internal UI jargon (DESIGN.md)
    const forbiddenJargonRe =
      /\b(?:WASM|Argon2id|AES-256-GCM|QPDF|WebCodecs|AcroForm|MozJPEG|U2-Net-P)\b/i;
    for (const [code, msg] of Object.entries(DIAGNOSTIC_ERROR_MESSAGES)) {
      expect(msg.trim().length, `Empty message for ${code}`).toBeGreaterThan(0);
      expect(forbiddenJargonRe.test(msg), `Forbidden jargon in ${code}: ${msg}`).toBe(false);
    }
  });

  it('never leaks sensitive strings across 500 randomized fuzz iterations', () => {
    const catalogueCodes = Object.keys(DIAGNOSTIC_ERROR_MESSAGES);
    const secretPool = [
      'Quarterly Payroll 2026.pdf',
      '/sdcard/DCIM/secret.mp4',
      'board-diagram.svg',
      'private-clip.mov',
      'vault-backup.enc',
      '/lock#secretFragmentToken123',
      '37.7749, -122.4194',
      'correct-horse-battery-staple',
      'at decryptEnvelope (/Users/alice/private.ts:42:11)',
      'C:\\Users\\alice\\Documents\\Tax Return 2026.pdf',
      'blob:https://tools.amrf.dev/secret-object-id-9988',
      'passphrase=UltraSecretPassword!99',
    ];
    const canaryTokens = [
      'Quarterly',
      'Payroll',
      'sdcard',
      'DCIM',
      'secret.mp4',
      'board-diagram',
      'private-clip',
      'vault-backup',
      'secretFragmentToken123',
      '37.7749',
      '-122.4194',
      'correct-horse-battery-staple',
      'decryptEnvelope',
      'alice',
      'Tax Return',
      'secret-object-id-9988',
      'UltraSecretPassword',
    ];

    // Deterministic xorshift32 PRNG for reproducible fuzzing
    let state = 0x5eed1234;
    const nextRand = (): number => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 0x1_0000_0000;
    };
    const pick = <T>(arr: readonly T[], fallback: T): T => {
      const idx = Math.floor(nextRand() * arr.length);
      return arr[idx] ?? fallback;
    };

    for (let i = 0; i < 500; i += 1) {
      const s1 = pick(secretPool, 'Quarterly Payroll 2026.pdf');
      const s2 = pick(secretPool, '/sdcard/DCIM/secret.mp4');
      const s3 = pick(secretPool, '37.7749, -122.4194');
      const combined = `${s1}\n${s2} | ${s3}`;
      const code = pick(catalogueCodes, 'MANUAL_REPORT');

      const payload: DiagnosticsInput = {
        toolsVersion: i % 3 === 0 ? combined : '1.0.0',
        toolId: 'lock',
        errorCode: code,
        browser: i % 2 === 0 ? s1 : `Chrome 135 (${s2})`,
        os: i % 2 === 0 ? s2 : `macOS 15.2 ${s3}`,
        viewport: i % 3 === 0 ? `1440x900 ${s1}` : '1440x900',
        isOffline: i % 2 === 0,
        isPWA: i % 3 === 0,
        fileMime: i % 2 === 0 ? `application/pdf; filename="${s1}"` : combined,
        fileSizeBytes: Math.floor(nextRand() * 300_000_000),
      };
      if (i % 4 === 0) Reflect.set(payload, 'toolId', s1);
      if (i % 5 === 0) Reflect.set(payload, 'fileSizeBucket', s3);
      Reflect.set(payload, 'message', combined);
      Reflect.set(payload, 'stack', combined);
      Reflect.set(payload, 'filename', s1);
      Reflect.set(payload, 'passphrase', s2);
      Reflect.set(payload, 'exif', s3);

      const report = buildDiagnosticsReport(payload, {
        userAgent: `Mozilla/5.0 (${s1}) AppleWebKit/537.36 Chrome/135.0 ${s2} ${s3}`,
        onLine: i % 2 === 1,
        innerWidth: 1280,
        innerHeight: 720,
        isStandalone: false,
      });

      const markdown = formatDiagnosticsMarkdown(report);
      const issueUrl = decodeURIComponent(buildGitHubIssueUrl(report));

      for (const canary of canaryTokens) {
        expect(markdown).not.toContain(canary);
        expect(issueUrl).not.toContain(canary);
      }
    }
  });

  it('buckets file sizes cleanly into closed categories', () => {
    expect(toFileSizeBucket(undefined)).toBe('none');
    expect(toFileSizeBucket(0)).toBe('none');
    expect(toFileSizeBucket(500_000)).toBe('< 1 MB');
    expect(toFileSizeBucket(5 * 1024 * 1024)).toBe('1-10 MB');
    expect(toFileSizeBucket(15 * 1024 * 1024)).toBe('10-25 MB');
    expect(toFileSizeBucket(30 * 1024 * 1024)).toBe('25-50 MB');
    expect(toFileSizeBucket(80 * 1024 * 1024)).toBe('50-100 MB');
    expect(toFileSizeBucket(150 * 1024 * 1024)).toBe('100-200 MB');
    expect(toFileSizeBucket(250 * 1024 * 1024)).toBe('> 200 MB');
  });
});
