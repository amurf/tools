import { describe, expect, it } from 'vite-plus/test';
import {
  buildCompressedFilename,
  computeResizedDimensions,
  formatByteSavings,
  formatToMime,
  hasWebpSignature,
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
    expect(formatToMime('webp')).toBe('image/webp');
    expect(buildCompressedFilename('vacation-photo.PNG', 'webp')).toBe('vacation-photo.webp');
    expect(buildCompressedFilename('portrait.jpeg', 'jpeg')).toBe('portrait.jpg');
  });

  it('computes aspect-locked resized dimensions without upscaling', () => {
    expect(computeResizedDimensions(2000, 1000, 1000, null)).toEqual({ width: 1000, height: 500 });
    expect(computeResizedDimensions(2000, 1000, null, 250)).toEqual({ width: 500, height: 250 });
    expect(computeResizedDimensions(2000, 1000, 1000, 400)).toEqual({ width: 800, height: 400 });
    expect(computeResizedDimensions(800, 600, 1920, 1080)).toEqual({ width: 800, height: 600 });
  });

  it('validates genuine RIFF...WEBP signatures, byte deltas, and unique ZIP filenames', () => {
    const webpHeader = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const pngHeader = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    expect(hasWebpSignature(webpHeader)).toBe(true);
    expect(hasWebpSignature(pngHeader)).toBe(false);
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
