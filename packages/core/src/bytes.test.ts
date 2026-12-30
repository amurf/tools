// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  canvasToBlob,
  formatByteSize,
  releaseCanvas,
  rotateClockwise90,
  rotateNormalizedBox90,
  toExactArrayBuffer,
} from './bytes.ts';
import { sanitizeDownloadFilename, triggerBrowserDownload } from './filename.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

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
    let clickedHref: string | null = null;
    let clickedDownload: string | null = null;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedHref = this.getAttribute('href');
      clickedDownload = this.download;
    });
    const beforeCount = document.body.children.length;

    triggerBrowserDownload('blob:mock-download', 'report.pdf');

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(clickedHref).toBe('blob:mock-download');
    expect(clickedDownload).toBe('report.pdf');
    expect(document.body.children.length).toBe(beforeCount);

    triggerBrowserDownload('blob:mock-unsafe', '../../CON\u202e.pdf');
    expect(clickedDownload).toBe('_CON.pdf');
  });

  it('sanitizes download filenames against traversal, bidi/control chars, Windows device names, and excessive length while preserving Unicode', () => {
    expect(sanitizeDownloadFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeDownloadFilename('folder\\sub\\invoice:2026*?.pdf')).toBe('invoice_2026__.pdf');
    expect(sanitizeDownloadFilename('report\u0000\u001f\u007f\u202efdp.exe')).toBe('reportfdp.exe');
    expect(sanitizeDownloadFilename('..hidden.txt.. ')).toBe('hidden.txt');
    expect(sanitizeDownloadFilename('CON.png')).toBe('_CON.png');
    expect(sanitizeDownloadFilename('nul')).toBe('_nul');
    expect(sanitizeDownloadFilename('lpt9.pdf')).toBe('_lpt9.pdf');
    expect(sanitizeDownloadFilename('console.png')).toBe('console.png');
    expect(sanitizeDownloadFilename('résumé 日本語 2026.pdf')).toBe('résumé 日本語 2026.pdf');
    expect(sanitizeDownloadFilename('../../../', 'fallback.pdf')).toBe('fallback.pdf');
    expect(sanitizeDownloadFilename('...', '../..')).toBe('download');

    const longName = `${'a'.repeat(220)}.pdf`;
    const capped = sanitizeDownloadFilename(longName);
    expect(capped.length).toBeLessThanOrEqual(180);
    expect(capped.endsWith('.pdf')).toBe(true);
  });

  it('zeroes canvas dimensions via releaseCanvas', () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    releaseCanvas(canvas);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it('resolves canvasToBlob via HTMLCanvasElement.toBlob', async () => {
    const canvas = document.createElement('canvas');
    const mockBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    vi.spyOn(canvas, 'toBlob').mockImplementation((cb) => {
      cb(mockBlob);
    });
    const result = await canvasToBlob(canvas, 'image/png', 0.9);
    expect(result).toBe(mockBlob);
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
