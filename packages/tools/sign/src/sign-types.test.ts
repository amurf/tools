import { describe, expect, it } from 'vite-plus/test';
import {
  buildSignedFilename,
  createCenteredStampRect,
  hitTestPageStamps,
  type PlacedStamp,
} from './sign-types.ts';

function makePlacedStamp(overrides: Partial<PlacedStamp> = {}): PlacedStamp {
  return {
    id: 'stamp-1',
    assetId: 'asset-1',
    kind: 'image',
    label: 'Signature',
    pageIndex: 0,
    rect: { x: 0.2, y: 0.3, width: 0.3, height: 0.12 },
    aspectRatio: 2.5,
    ...overrides,
  };
}

describe('tool-sign placement helpers, hit-test remapping, and filenames', () => {
  it('maps @tools/core overlay hit results to { stampId, target } and preserves topmost paint order', () => {
    const bottom = makePlacedStamp({
      id: 'bottom',
      rect: { x: 0.2, y: 0.2, width: 0.3, height: 0.15 },
    });
    const top = makePlacedStamp({
      id: 'top',
      rect: { x: 0.25, y: 0.22, width: 0.3, height: 0.15 },
    });
    const viewport = { width: 600, height: 800 };

    expect(hitTestPageStamps([bottom, top], null, { x: 0.3, y: 0.28 }, viewport)).toEqual({
      stampId: 'top',
      target: 'move',
    });
    expect(hitTestPageStamps([bottom, top], 'top', { x: 0.55, y: 0.22 }, viewport)).toEqual({
      stampId: 'top',
      target: 'delete',
    });
    expect(hitTestPageStamps([bottom, top], 'top', { x: 0.02, y: 0.02 }, viewport)).toBeNull();
  });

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
