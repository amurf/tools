import { describe, expect, it } from 'vite-plus/test';
import { buildSignedFilename, createCenteredStampRect } from './sign-types.ts';

describe('tool-sign placement helpers and filenames', () => {
  it('creates well-proportioned centered initial rects and clean -signed.pdf export filenames', () => {
    const centered = createCenteredStampRect(3.0, 600 / 800, 0);
    expect(centered.x).toBeGreaterThan(0.1);
    expect(centered.x + centered.width).toBeLessThan(0.95);
    expect(centered.y).toBeGreaterThan(0.1);
    expect(centered.y + centered.height).toBeLessThan(0.95);

    expect(buildSignedFilename('apartment-lease.pdf')).toBe('apartment-lease-signed.pdf');
    expect(buildSignedFilename('NDA.PDF')).toBe('NDA-signed.pdf');
    expect(buildSignedFilename('contract')).toBe('contract-signed.pdf');
    expect(buildSignedFilename('  ')).toBe('document-signed.pdf');
  });
});
