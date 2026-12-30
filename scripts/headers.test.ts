import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  IMMUTABLE_ASSET_CACHE_CONTROL,
  REQUIRED_CSP_DIRECTIVES,
  REQUIRED_SECURITY_HEADERS,
  getHeadersForPath,
  parseHeadersFile,
} from './headers.mjs';

function toLowerCaseKeys(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
}

describe('Cloudflare Pages _headers parser', () => {
  it('parses path rules and applies later overrides case-insensitively', () => {
    const rules = parseHeadersFile(
      [
        '# comment',
        '/*',
        '  Cache-Control: no-cache',
        '  X-Content-Type-Options: nosniff',
        '',
        '/assets/*',
        '  cache-control: public, max-age=31536000, immutable',
      ].join('\n'),
    );

    const rootHeaders = getHeadersForPath(rules, '/');
    expect(rootHeaders['Cache-Control']).toBe('no-cache');
    expect(rootHeaders['X-Content-Type-Options']).toBe('nosniff');

    const assetHeaders = getHeadersForPath(rules, '/assets/app-123.js');
    expect(assetHeaders['cache-control']).toBe(IMMUTABLE_ASSET_CACHE_CONTROL);
    expect('Cache-Control' in assetHeaders).toBe(false);
    expect(assetHeaders['X-Content-Type-Options']).toBe('nosniff');
  });

  it('supports Cloudflare Pages ! Header-Name detach directives case-insensitively and rejects malformed detach lines', () => {
    const rules = parseHeadersFile(
      [
        '/*',
        '  Cache-Control: no-cache',
        '  X-Custom-Debug: enabled',
        '',
        '/assets/*',
        '  ! cache-control',
        '  Cache-Control: public, max-age=31536000, immutable',
        '  ! x-custom-debug',
      ].join('\n'),
    );

    const rootHeaders = getHeadersForPath(rules, '/');
    expect(rootHeaders['Cache-Control']).toBe('no-cache');
    expect(rootHeaders['X-Custom-Debug']).toBe('enabled');

    const assetHeaders = getHeadersForPath(rules, '/assets/app-123.js');
    expect(assetHeaders['Cache-Control']).toBe(IMMUTABLE_ASSET_CACHE_CONTROL);
    expect('X-Custom-Debug' in assetHeaders).toBe(false);

    expect(() => parseHeadersFile('/*\n  !')).toThrow(/Malformed header detach line/);
    expect(() => parseHeadersFile('/*\n  ! Bad: Value')).toThrow(/Malformed header detach line/);
  });

  it('rejects malformed header lines', () => {
    expect(() => parseHeadersFile('  Orphan-Header: value')).toThrow(/before any path pattern/);
    expect(() => parseHeadersFile('/*\n  NoColonLine')).toThrow(/Malformed header line/);
  });

  it('validates apps/web/public/_headers contains all required security and privacy headers', () => {
    const headersPath = path.resolve(process.cwd(), 'apps/web/public/_headers');
    const rules = parseHeadersFile(readFileSync(headersPath, 'utf8'));

    for (const route of ['/', '/about']) {
      const pageHeaders = toLowerCaseKeys(getHeadersForPath(rules, route));
      for (const directive of REQUIRED_CSP_DIRECTIVES) {
        expect(pageHeaders['content-security-policy']).toContain(directive);
      }
      expect(pageHeaders['content-security-policy']).toContain("img-src 'self' blob: data:");
      for (const [name, expected] of Object.entries(REQUIRED_SECURITY_HEADERS)) {
        expect(pageHeaders[name]).toBe(expected);
      }
      expect(pageHeaders['permissions-policy']).toBe(
        'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
      );
      expect(pageHeaders['cache-control']).toBe('no-cache');
    }

    const assetsRule = rules.find((rule) => rule.pattern === '/assets/*');
    expect(assetsRule?.headers).toEqual([
      ['Cache-Control', null],
      ['Cache-Control', IMMUTABLE_ASSET_CACHE_CONTROL],
    ]);

    const assetHeaders = toLowerCaseKeys(getHeadersForPath(rules, '/assets/index-abc.js'));
    for (const directive of REQUIRED_CSP_DIRECTIVES) {
      expect(assetHeaders['content-security-policy']).toContain(directive);
    }
    expect(assetHeaders['content-security-policy']).toContain("img-src 'self' blob: data:");
    for (const [name, expected] of Object.entries(REQUIRED_SECURITY_HEADERS)) {
      expect(assetHeaders[name]).toBe(expected);
    }
    expect(assetHeaders['permissions-policy']).toBe(
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
    );
    expect(assetHeaders['cache-control']).toBe(IMMUTABLE_ASSET_CACHE_CONTROL);
    expect(assetHeaders['cross-origin-resource-policy']).toBe('same-origin');
  });
});
