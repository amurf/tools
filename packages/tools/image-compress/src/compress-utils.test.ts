import { describe, expect, it } from 'vite-plus/test';
import {
  buildCompressedFilename,
  formatByteSavings,
  makeUniqueZipNames,
  resolveOutputFormat,
} from './compress-utils.ts';

describe('Image Compress utilities', () => {
  it('resolves output formats and filenames cleanly', () => {
    expect(resolveOutputFormat('keep', 'image/png')).toBe('png');
    expect(resolveOutputFormat('keep', 'image/webp')).toBe('webp');
    expect(resolveOutputFormat('keep', 'image/jpeg')).toBe('jpeg');
    expect(resolveOutputFormat('keep', '', 'diagram.PNG')).toBe('png');
    expect(resolveOutputFormat('keep', '', 'photo.webp')).toBe('webp');
    expect(resolveOutputFormat('keep', '', 'camera.jpeg')).toBe('jpeg');
    expect(resolveOutputFormat('webp', 'image/jpeg')).toBe('webp');
    expect(buildCompressedFilename('vacation-photo.PNG', 'webp')).toBe('vacation-photo.webp');
    expect(buildCompressedFilename('portrait.jpeg', 'jpeg')).toBe('portrait.jpg');
  });

  it('computes byte deltas and unique ZIP filenames', () => {
    expect(formatByteSavings(1000, 400)).toEqual({ deltaPercent: -60, label: '-60%', saved: true });
    expect(formatByteSavings(1000, 1200)).toEqual({
      deltaPercent: 20,
      label: '+20%',
      saved: false,
    });
    expect(makeUniqueZipNames(['photo.jpg', 'photo.jpg', 'Photo.JPG', 'banner.webp'])).toEqual([
      'photo.jpg',
      'photo-2.jpg',
      'Photo-3.JPG',
      'banner.webp',
    ]);
  });
});
