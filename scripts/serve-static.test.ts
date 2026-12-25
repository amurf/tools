import { Buffer } from 'node:buffer';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vite-plus/test';
import { compressPayload, selectContentEncoding } from './serve-static.mjs';

describe('serve-static CDN compression parity', () => {
  const samplePayload = Buffer.from('Privacy-first static asset '.repeat(120), 'utf8');

  it('prefers brotli over gzip for compressible assets and skips pre-compressed formats', () => {
    expect(selectContentEncoding('gzip, deflate, br', '.wasm', samplePayload.length)).toBe('br');
    expect(selectContentEncoding('gzip, deflate', '.traineddata', samplePayload.length)).toBe(
      'gzip',
    );
    expect(selectContentEncoding('br;q=0.5, gzip;q=1.0', '.onnx', samplePayload.length)).toBe(
      'gzip',
    );
    expect(selectContentEncoding('br;q=0, gzip', '.js', samplePayload.length)).toBe('gzip');
    expect(selectContentEncoding('gzip, br', '.woff2', samplePayload.length)).toBeNull();
    expect(selectContentEncoding('gzip, br', '.png', samplePayload.length)).toBeNull();
    expect(selectContentEncoding('gzip, br', '.js', 256)).toBeNull();
    expect(selectContentEncoding(undefined, '.html', samplePayload.length)).toBeNull();
  });

  it('round-trips brotli and gzip payloads identically to source bytes', () => {
    const br = compressPayload(samplePayload, 'br');
    expect(br.length).toBeLessThan(samplePayload.length);
    expect(brotliDecompressSync(br).equals(samplePayload)).toBe(true);

    const gz = compressPayload(samplePayload, 'gzip');
    expect(gz.length).toBeLessThan(samplePayload.length);
    expect(gunzipSync(gz).equals(samplePayload)).toBe(true);
  });
});
