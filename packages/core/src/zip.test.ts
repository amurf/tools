import { describe, expect, it } from 'vite-plus/test';
import { buildSafeZipBlob, sanitizeZipEntries } from './zip.ts';

describe('safe flat ZIP helper', () => {
  it('flattens traversal paths, strips bidi/control chars, prefixes Windows reserved names, and deduplicates case-insensitively', () => {
    const normalized = sanitizeZipEntries([
      { name: '../../secret/photo.jpg', payload: 1 },
      { name: 'dir\\photo.jpg', payload: 2 },
      { name: 'Photo.JPG', payload: 3 },
      { name: 'CON.png', payload: 4 },
      { name: 'report\u202efdp.pdf', payload: 5 },
      { name: '../../..', payload: 6 },
      { name: '...', payload: 7 },
    ]);

    expect(normalized.map((entry) => entry.name)).toEqual([
      'photo.jpg',
      'photo-2.jpg',
      'Photo-3.JPG',
      '_CON.png',
      'reportfdp.pdf',
      'item',
      'item-2',
    ]);
    expect(normalized.map((entry) => entry.payload)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('builds a valid PK ZIP blob with sanitized flat entry filenames', async () => {
    const blob = await buildSafeZipBlob([
      { name: '../nested/receipt.txt', input: new TextEncoder().encode('hello') },
      { name: 'nested\\receipt.txt', input: new TextEncoder().encode('world') },
      { name: 'NUL.txt', input: new TextEncoder().encode('safe') },
    ]);

    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(bytes[0]).toBe(0x50); // 'P'
    expect(bytes[1]).toBe(0x4b); // 'K'
    const latin1 = new TextDecoder('latin1').decode(bytes);
    expect(latin1).toContain('receipt.txt');
    expect(latin1).toContain('receipt-2.txt');
    expect(latin1).toContain('_NUL.txt');
    expect(latin1).not.toContain('../');
    expect(latin1).not.toContain('nested/');
  });
});
