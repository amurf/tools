import { describe, expect, it, vi } from 'vite-plus/test';
import type { WorkerErrorEventLike, WorkerLike, WorkerMessageEventLike } from '@suite/core';
import { encodeRgbaFramesToGif } from './gif-encoder.ts';
import { GifEncodeError, createGifEncoderRunner } from './gif-runner.ts';

function makeSolidRgbaFrame(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return data;
}

function findSubsequence(haystack: Uint8Array, needle: readonly number[]): number {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function extractGceDelaysCentiseconds(gifBytes: Uint8Array): number[] {
  const delays: number[] = [];
  for (let i = 0; i < gifBytes.length - 7; i++) {
    if (
      gifBytes[i] === 0x21 &&
      gifBytes[i + 1] === 0xf9 &&
      gifBytes[i + 2] === 0x04 &&
      gifBytes[i + 7] === 0x00
    ) {
      const lo = gifBytes[i + 4] ?? 0;
      const hi = gifBytes[i + 5] ?? 0;
      delays.push(lo | (hi << 8));
    }
  }
  return delays;
}

const NETSCAPE_LOOP_FOREVER = [
  0x21,
  0xff,
  0x0b,
  ...'NETSCAPE2.0'.split('').map((c) => c.charCodeAt(0)),
  0x03,
  0x01,
  0x00,
  0x00,
  0x00,
];

describe('encodeRgbaFramesToGif (gifenc)', () => {
  it('encodes synthetic RGBA frames into a valid GIF89a with accurate dimensions, delays, and infinite loop extension', async () => {
    const frames = [
      makeSolidRgbaFrame(16, 12, 220, 40, 40),
      makeSolidRgbaFrame(16, 12, 40, 180, 70),
      makeSolidRgbaFrame(16, 12, 50, 90, 230),
    ];
    const progressMarks: number[] = [];

    const gif = await encodeRgbaFramesToGif(
      {
        width: 16,
        height: 12,
        frames,
        delayMs: 120,
        maxColors: 64,
        loop: true,
      },
      (pct) => progressMarks.push(pct),
    );

    const header = String.fromCharCode(...gif.subarray(0, 6));
    expect(header).toBe('GIF89a');

    // Logical Screen Descriptor width (LE) and height (LE)
    const width = (gif[6] ?? 0) | ((gif[7] ?? 0) << 8);
    const height = (gif[8] ?? 0) | ((gif[9] ?? 0) << 8);
    expect(width).toBe(16);
    expect(height).toBe(12);

    // NETSCAPE2.0 infinite loop application extension
    expect(findSubsequence(gif, NETSCAPE_LOOP_FOREVER)).toBeGreaterThan(0);

    // Graphic Control Extensions: 3 frames, each 12 centiseconds (120 ms)
    expect(extractGceDelaysCentiseconds(gif)).toEqual([12, 12, 12]);

    // GIF trailer byte
    expect(gif[gif.length - 1]).toBe(0x3b);

    // Progress updates reached 100
    expect(progressMarks.length).toBeGreaterThanOrEqual(3);
    expect(progressMarks[progressMarks.length - 1]).toBe(100);
  });

  it('omits NETSCAPE2.0 loop extension when loop is false (play once)', async () => {
    const frames = [makeSolidRgbaFrame(8, 8, 255, 255, 255), makeSolidRgbaFrame(8, 8, 20, 20, 20)];

    const gif = await encodeRgbaFramesToGif({
      width: 8,
      height: 8,
      frames,
      delayMs: 200,
      maxColors: 128,
      loop: false,
    });

    const header = String.fromCharCode(...gif.subarray(0, 6));
    expect(header).toBe('GIF89a');
    expect(findSubsequence(gif, NETSCAPE_LOOP_FOREVER)).toBe(-1);
    expect(extractGceDelaysCentiseconds(gif)).toEqual([20, 20]);
    expect(gif[gif.length - 1]).toBe(0x3b);
  });
});

function createMockWorker() {
  const listeners = new Map<string, Set<(...args: never[]) => void>>([
    ['message', new Set()],
    ['error', new Set()],
  ]);
  const posted: { readonly message: unknown; readonly transfer: Transferable[] }[] = [];
  const terminate = vi.fn();

  const worker: WorkerLike = {
    postMessage(message: unknown, transfer: Transferable[]) {
      posted.push({ message, transfer });
    },
    terminate,
    addEventListener(
      type: 'message' | 'error',
      listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
    ) {
      listeners.get(type)?.add(listener);
    },
    removeEventListener(
      type: 'message' | 'error',
      listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
    ) {
      listeners.get(type)?.delete(listener);
    },
  };

  return {
    worker,
    posted,
    terminate,
    emitMessage(data: unknown) {
      for (const listener of listeners.get('message') ?? []) {
        Reflect.apply(listener, worker, [{ data }]);
      }
    },
  };
}

describe('createGifEncoderRunner', () => {
  it('transfers frame buffers, streams progress, and terminates the ephemeral worker on completion', async () => {
    const mock = createMockWorker();
    const runner = createGifEncoderRunner({ createWorker: () => mock.worker });

    const frameA = makeSolidRgbaFrame(4, 4, 255, 0, 0);
    const frameB = makeSolidRgbaFrame(4, 4, 0, 255, 0);
    const progressValues: number[] = [];

    const promise = runner.encode(
      {
        width: 4,
        height: 4,
        frames: [frameA, frameB],
        delayMs: 100,
        maxColors: 128,
        loop: true,
      },
      { onProgress: (pct) => progressValues.push(pct) },
    );

    expect(mock.posted).toHaveLength(1);
    expect(mock.posted[0]?.transfer).toHaveLength(2);
    expect(runner.isRunning()).toBe(true);

    mock.emitMessage({ type: 'progress', progress: 50 });
    const fakeGif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x3b]);
    mock.emitMessage({ type: 'result', data: fakeGif });

    const result = await promise;
    expect(result).toEqual(fakeGif);
    expect(progressValues).toEqual([50]);
    expect(mock.terminate).toHaveBeenCalledTimes(1);
    expect(runner.isRunning()).toBe(false);
  });

  it('immediately terminates the worker and rejects with CANCELLED when cancelled or disposed', async () => {
    const mock = createMockWorker();
    const runner = createGifEncoderRunner({ createWorker: () => mock.worker });

    const promise = runner.encode({
      width: 4,
      height: 4,
      frames: [makeSolidRgbaFrame(4, 4, 10, 20, 30)],
      delayMs: 100,
      maxColors: 64,
      loop: true,
    });

    runner.cancel();

    await expect(promise).rejects.toMatchObject({
      name: 'GifEncodeError',
      code: 'CANCELLED',
    });
    expect(mock.terminate).toHaveBeenCalledTimes(1);
    expect(runner.isRunning()).toBe(false);

    // Also verify dispose terminates an active worker
    const mock2 = createMockWorker();
    const runner2 = createGifEncoderRunner({ createWorker: () => mock2.worker });
    const promise2 = runner2.encode({
      width: 4,
      height: 4,
      frames: [makeSolidRgbaFrame(4, 4, 10, 20, 30)],
      delayMs: 100,
      maxColors: 64,
      loop: true,
    });

    runner2.dispose();
    await expect(promise2).rejects.toBeInstanceOf(GifEncodeError);
    expect(mock2.terminate).toHaveBeenCalledTimes(1);
  });
});
