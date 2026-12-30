import { describe, expect, it } from 'vite-plus/test';
import {
  buildDiagnosticsReport,
  buildGitHubIssueUrl,
  formatDiagnosticsMarkdown,
  toFileSizeBucket,
  type DiagnosticsInput,
} from './diagnostics.ts';
import { TOOLS_ORIGIN } from './tools.ts';

describe('diagnostics scrubber', () => {
  it('serializes all 11 allowlisted fields cleanly into compact Markdown', () => {
    const report = buildDiagnosticsReport(
      {
        toolsVersion: '1.0.0',
        toolId: 'compress',
        errorCode: 'WASM_LOAD_FAILED',
        message: 'Could not load WebP encoder chunk while offline.',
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
        '- message: Could not load WebP encoder chunk while offline.',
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

  it('strips stack traces, filenames, URL #fragments, EXIF, passphrases, and unknown properties', () => {
    const untrustedPayload = Object.assign(
      {
        toolId: 'lock' as const,
        errorCode: 'CRYPTO_FAILED',
        message: `Failed on /Users/alice/secret-tax-return.pdf at ${TOOLS_ORIGIN}/lock#TopSecretFragmentPayload9999 with GPS 37°46'29"N\n    at decryptEnvelope (/app/src/crypto.ts:42:11)\n    at runWorker`,
        fileMime: 'application/pdf; name=secret-tax-return.pdf',
      },
      {
        stack: 'Error: boom\n at secretFunction (/Users/alice/private.ts:10:2)',
        filename: 'my-passport-scan.pdf',
        fileName: 'my-passport-scan.pdf',
        fragment: '#my-secret-key-fragment',
        exif: 'Apple iPhone 16 Pro GPS 37.7749,-122.4194',
        passphrase: 'correct-horse-battery-staple',
        rawBytes: 'super-secret-contents',
      },
    ) satisfies DiagnosticsInput & Record<string, unknown>;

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
    expect(params.get('diagnostics')).toBe(markdown);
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
