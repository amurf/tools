// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vite-plus/test';
import {
  formatByteSize,
  releaseCanvas,
  rotateClockwise90,
  rotateNormalizedBox90,
  toExactArrayBuffer,
  triggerBrowserDownload,
} from './bytes.ts';

describe('bytes and browser helpers', () => {
  it('formats byte sizes across B, KB, and MB ranges', () => {
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(2048)).toBe('2.0 KB');
    expect(formatByteSize(2 * 1024 * 1024)).toBe('2.00 MB');
  });

  it('copies Uint8Array slices into exact standalone ArrayBuffers', () => {
    const backing = new Uint8Array([10, 20, 30, 40, 50]);
    const slice = backing.subarray(1, 4);
    const exact = toExactArrayBuffer(slice);
    expect(exact.byteLength).toBe(3);
    expect(Array.from(new Uint8Array(exact))).toEqual([20, 30, 40]);
  });

  it('triggers a browser download via a temporary anchor element and removes it cleanly', () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const beforeCount = document.body.children.length;

    triggerBrowserDownload('blob:mock-download', 'report.pdf');

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(document.body.children.length).toBe(beforeCount);
    clickSpy.mockRestore();
  });

  it('zeroes canvas dimensions via releaseCanvas', () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    releaseCanvas(canvas);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it('rotates quarter turns and normalized boxes clockwise by 90 degrees', () => {
    expect(rotateClockwise90(0)).toBe(90);
    expect(rotateClockwise90(90)).toBe(180);
    expect(rotateClockwise90(180)).toBe(270);
    expect(rotateClockwise90(270)).toBe(0);

    const rotated = rotateNormalizedBox90({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
    expect(rotated.x).toBeCloseTo(0.4, 5);
    expect(rotated.y).toBeCloseTo(0.1, 5);
    expect(rotated.width).toBeCloseTo(0.4, 5);
    expect(rotated.height).toBeCloseTo(0.3, 5);
  });
});
