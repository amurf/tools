// @vitest-environment happy-dom
import type { WorkerErrorEventLike, WorkerLike, WorkerMessageEventLike } from '@tools/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  ImageEngineError,
  clampCanvasDimensions,
  computeAspectFitDimensions,
  createImageCodecRunner,
  encodeCleanImage,
  hasWebpSignature,
  imageFormatToExtension,
  imageFormatToMime,
  releaseCanvas,
} from './index.ts';

class MockCodecWorker implements WorkerLike {
  terminated = false;
  lastPostedData: unknown = null;
  lastTransfer: Transferable[] | undefined;
  private readonly listeners = new Map<string, Set<(...args: never[]) => void>>([
    ['message', new Set()],
    ['error', new Set()],
  ]);
  private readonly onPost: (worker: MockCodecWorker, data: unknown) => void;

  constructor(onPost: (worker: MockCodecWorker, data: unknown) => void) {
    this.onPost = onPost;
  }

  postMessage(message: unknown, transfer?: Transferable[]): void {
    this.lastPostedData = message;
    this.lastTransfer = transfer;
    this.onPost(this, message);
  }

  terminate(): void {
    this.terminated = true;
  }

  addEventListener(
    type: 'message' | 'error',
    listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
  ): void {
    this.listeners.get(type)?.add(listener);
  }

  removeEventListener(
    type: 'message' | 'error',
    listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
  ): void {
    this.listeners.get(type)?.delete(listener);
  }

  emitMessage(data: unknown): void {
    const handlers = this.listeners.get('message');
    if (!handlers) return;
    for (const listener of handlers) {
      Reflect.apply(listener, this, [{ data }]);
    }
  }

  emitError(message: string): void {
    const handlers = this.listeners.get('error');
    if (!handlers) return;
    for (const listener of handlers) {
      Reflect.apply(listener, this, [{ message }]);
    }
  }
}

const VALID_WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const PNG_HEADER_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.byteLength);
  new DataView(chunk.buffer).setUint32(0, data.byteLength, false);
  for (let i = 0; i < 4; i += 1) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  return chunk;
}

describe('engine-image canvas clamping & format utilities', () => {
  it('clamps oversized mobile dimensions to 4096px max edge and <= 16 MP while preserving aspect ratio', () => {
    const desktop = clampCanvasDimensions(6000, 4000, { isMobile: false, isIosSafari: false });
    expect(desktop).toEqual({ width: 6000, height: 4000, scale: 1, wasClamped: false });

    const mobileWide = clampCanvasDimensions(8000, 4000, { isMobile: true, isIosSafari: true });
    expect(mobileWide.width).toBe(4096);
    expect(mobileWide.height).toBe(2048);
    expect(mobileWide.wasClamped).toBe(true);
    expect(mobileWide.width * mobileWide.height).toBeLessThanOrEqual(16_777_216);

    // Explicitly check pixel-area cap independently of edge cap
    const iosSquare = clampCanvasDimensions(5000, 5000, {
      isMobile: false,
      isIosSafari: true,
      maxEdgePx: null,
    });
    expect(iosSquare.wasClamped).toBe(true);
    expect(iosSquare.width * iosSquare.height).toBeLessThanOrEqual(16_777_216);
    expect(iosSquare.width).toBe(iosSquare.height);
  });

  it('computes aspect-fit dimensions without upscaling and validates WebP signatures', () => {
    expect(computeAspectFitDimensions(1200, 800, 600, 600)).toEqual({ width: 600, height: 400 });
    expect(computeAspectFitDimensions(300, 200, 1000, 1000)).toEqual({ width: 300, height: 200 });

    expect(hasWebpSignature(VALID_WEBP_BYTES)).toBe(true);
    expect(hasWebpSignature(PNG_HEADER_BYTES)).toBe(false);
    expect(hasWebpSignature(new Uint8Array(4))).toBe(false);

    expect(imageFormatToMime('jpeg')).toBe('image/jpeg');
    expect(imageFormatToMime('png')).toBe('image/png');
    expect(imageFormatToMime('webp')).toBe('image/webp');
    expect(imageFormatToExtension('jpeg')).toBe('jpg');
    expect(imageFormatToExtension('png')).toBe('png');
    expect(imageFormatToExtension('webp')).toBe('webp');

    const canvas = document.createElement('canvas');
    canvas.width = 100;
    canvas.height = 50;
    releaseCanvas(canvas);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });
});

describe('engine-image ephemeral codec worker adapter', () => {
  it('encodes via ephemeral worker, verifies WebP RIFF signature, and terminates worker immediately', async () => {
    const workers: MockCodecWorker[] = [];
    const runner = createImageCodecRunner({
      createWorker: () => {
        const worker = new MockCodecWorker((w) => {
          queueMicrotask(() => {
            w.emitMessage({ type: 'result', data: VALID_WEBP_BYTES });
          });
        });
        workers.push(worker);
        return worker;
      },
    });

    const rgba = new Uint8ClampedArray(4 * 4);
    const result = await runner.encode({
      rgba,
      width: 2,
      height: 2,
      format: 'webp',
      quality: 80,
    });

    expect(result.mime).toBe('image/webp');
    expect(result.usedNativeFallback).toBe(false);
    expect(result.bytes).toEqual(VALID_WEBP_BYTES);
    expect(workers[0]?.terminated).toBe(true);
    expect(workers[0]?.lastTransfer).toHaveLength(1);
    // Caller's original RGBA buffer is copied before transfer so detaching the transfer leaves caller intact
    const transferred = workers[0]?.lastTransfer?.[0];
    expect(transferred).toBeInstanceOf(ArrayBuffer);
    expect(transferred).not.toBe(rgba.buffer);
    if (transferred instanceof ArrayBuffer) {
      expect(transferred.byteLength).toBe(16);
    }
  });

  it('rejects non-WebP output bytes for webp format and terminates worker', async () => {
    const workers: MockCodecWorker[] = [];
    const runner = createImageCodecRunner({
      createWorker: () => {
        const worker = new MockCodecWorker((w) => {
          queueMicrotask(() => {
            w.emitMessage({ type: 'result', data: PNG_HEADER_BYTES });
          });
        });
        workers.push(worker);
        return worker;
      },
    });

    await expect(
      runner.encode({
        rgba: new Uint8ClampedArray(16),
        width: 2,
        height: 2,
        format: 'webp',
        quality: 80,
      }),
    ).rejects.toMatchObject({
      name: 'ImageEngineError',
      code: 'ENCODE_FAILED',
    });
    expect(workers[0]?.terminated).toBe(true);
  });

  it('terminates worker and maps cancellation and worker failures to typed ImageEngineError codes', async () => {
    const workers: MockCodecWorker[] = [];
    const cancelRunner = createImageCodecRunner({
      createWorker: () => {
        const worker = new MockCodecWorker(() => {
          // Never resolves so cancel() interrupts it
        });
        workers.push(worker);
        return worker;
      },
    });

    const pending = cancelRunner.encode({
      rgba: new Uint8ClampedArray(16),
      width: 2,
      height: 2,
      format: 'jpeg',
      quality: 78,
    });
    cancelRunner.cancel();

    await expect(pending).rejects.toBeInstanceOf(ImageEngineError);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(workers[0]?.terminated).toBe(true);

    const failingRunner = createImageCodecRunner({
      createWorker: () =>
        new MockCodecWorker((worker) => {
          queueMicrotask(() => {
            worker.emitError('WASM fetch failed offline');
          });
        }),
    });

    await expect(
      failingRunner.encode({
        rgba: new Uint8ClampedArray(16),
        width: 2,
        height: 2,
        format: 'webp',
        quality: 78,
        allowNativeFallback: true,
      }),
    ).rejects.toMatchObject({ code: 'WASM_UNAVAILABLE' });
  });

  it('classifies WORKER_BUSY and online runtime encoder errors as ENCODE_FAILED rather than WASM_UNAVAILABLE', async () => {
    const busyRunner = createImageCodecRunner({
      createWorker: () => new MockCodecWorker(() => {}),
    });
    const rgba = new Uint8ClampedArray(4 * 4 * 4).fill(200);
    const first = busyRunner.encode({
      rgba,
      width: 4,
      height: 4,
      format: 'jpeg',
      quality: 80,
    });

    await expect(
      busyRunner.encode({
        rgba,
        width: 4,
        height: 4,
        format: 'jpeg',
        quality: 80,
      }),
    ).rejects.toMatchObject({
      name: 'ImageEngineError',
      code: 'ENCODE_FAILED',
    });

    busyRunner.cancel();
    await expect(first).rejects.toMatchObject({ code: 'CANCELLED' });
    busyRunner.dispose();

    const runtimeErrRunner = createImageCodecRunner({
      createWorker: () =>
        new MockCodecWorker((worker) => {
          queueMicrotask(() => {
            worker.emitMessage({
              type: 'error',
              message: 'MozJPEG encoder returned empty output.',
            });
          });
        }),
    });

    await expect(
      runtimeErrRunner.encode({
        rgba,
        width: 4,
        height: 4,
        format: 'webp',
        quality: 80,
        allowNativeFallback: true,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ImageEngineError &&
        err.code === 'ENCODE_FAILED' &&
        !err.message.includes('MozJPEG'),
    );
    runtimeErrRunner.dispose();
  });

  it('encodeCleanImage strips Safari-injected PNG eXIf chunks, honors AbortSignal, and releases canvas', async () => {
    const enc = new TextEncoder();
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = makePngChunk('IHDR', new Uint8Array(13));
    const exif = makePngChunk('eXIf', enc.encode('MM\0*SAFARI_EXIF'));
    const idat = makePngChunk('IDAT', new Uint8Array([0x78, 0x9c, 0x01]));
    const iend = makePngChunk('IEND', new Uint8Array(0));
    const dirtyPng = new Uint8Array(
      sig.byteLength + ihdr.byteLength + exif.byteLength + idat.byteLength + iend.byteLength,
    );
    let offset = 0;
    for (const part of [sig, ihdr, exif, idat, iend]) {
      dirtyPng.set(part, offset);
      offset += part.byteLength;
    }

    const fakeCanvas = {
      width: 64,
      height: 32,
      toBlob(cb: BlobCallback, type?: string) {
        cb(new Blob([dirtyPng], { type: type ?? 'image/png' }));
      },
    };

    const encoded = await encodeCleanImage({
      canvas: fakeCanvas,
      format: 'png',
      releaseAfter: true,
    });

    expect(encoded.width).toBe(64);
    expect(encoded.height).toBe(32);
    expect(encoded.mime).toBe('image/png');
    expect(fakeCanvas.width).toBe(0);
    expect(fakeCanvas.height).toBe(0);
    const ascii = new TextDecoder('latin1').decode(encoded.bytes);
    expect(ascii).not.toContain('eXIf');
    expect(ascii).not.toContain('SAFARI_EXIF');

    const ctrl = new AbortController();
    ctrl.abort();
    await expect(
      encodeCleanImage({
        rgba: new Uint8ClampedArray(16),
        width: 2,
        height: 2,
        format: 'webp',
        signal: ctrl.signal,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof ImageEngineError && err.code === 'CANCELLED',
    );

    // Mid-encode abort on native PNG path rejects with CANCELLED and releases canvas
    const midAbort = new AbortController();
    const midAbortCanvas = {
      width: 32,
      height: 16,
      toBlob(cb: BlobCallback, type?: string) {
        midAbort.abort();
        cb(new Blob([dirtyPng], { type: type ?? 'image/png' }));
      },
    };
    await expect(
      encodeCleanImage({
        canvas: midAbortCanvas,
        format: 'png',
        releaseAfter: true,
        signal: midAbort.signal,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof ImageEngineError && err.code === 'CANCELLED',
    );
    expect(midAbortCanvas.width).toBe(0);
    expect(midAbortCanvas.height).toBe(0);

    // Canvas with releaseAfter: true is zeroed even if extractRgba throws before worker run
    const brokenCanvas = {
      width: 48,
      height: 24,
      toBlob(cb: BlobCallback) {
        cb(null);
      },
      getContext() {
        return null;
      },
    };
    const runner = createImageCodecRunner({ createWorker: () => new MockCodecWorker(() => {}) });
    await expect(
      runner.encode({
        canvas: brokenCanvas,
        format: 'webp',
        releaseAfter: true,
      }),
    ).rejects.toMatchObject({ code: 'ENCODE_FAILED' });
    expect(brokenCanvas.width).toBe(0);
    expect(brokenCanvas.height).toBe(0);
    runner.dispose();
  });
});
