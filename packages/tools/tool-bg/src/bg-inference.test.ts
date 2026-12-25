import { describe, expect, it, vi } from 'vite-plus/test';
import {
  IOS_MAX_CANVAS_PIXELS,
  MOBILE_EDIT_MAX_EDGE_PX,
  type WorkerErrorEventLike,
  type WorkerLike,
  type WorkerMessageEventLike,
} from '@suite/core';
import { BgInferenceError, createBgInferenceRunner } from './bg-inference.ts';
import { renderCutoutToBlob, resolveBgWorkingDimensions } from './bg-export.ts';

class MockSegmentationWorker implements WorkerLike {
  readonly messageListeners = new Set<(event: WorkerMessageEventLike) => void>();
  readonly errorListeners = new Set<(event: WorkerErrorEventLike) => void>();
  terminated = false;
  lastMessage: unknown = null;
  private readonly mode: 'success' | 'error' | 'hang';

  constructor(mode: 'success' | 'error' | 'hang' = 'success') {
    this.mode = mode;
  }

  addEventListener(
    ...args:
      | ['message', (event: WorkerMessageEventLike) => void]
      | ['error', (event: WorkerErrorEventLike) => void]
  ): void {
    if (args[0] === 'message') {
      this.messageListeners.add(args[1]);
    } else {
      this.errorListeners.add(args[1]);
    }
  }

  removeEventListener(
    ...args:
      | ['message', (event: WorkerMessageEventLike) => void]
      | ['error', (event: WorkerErrorEventLike) => void]
  ): void {
    if (args[0] === 'message') {
      this.messageListeners.delete(args[1]);
    } else {
      this.errorListeners.delete(args[1]);
    }
  }

  postMessage(message: unknown): void {
    this.lastMessage = message;
    if (this.mode === 'hang') return;
    queueMicrotask(() => {
      if (this.terminated) return;
      if (this.mode === 'error') {
        for (const fn of this.messageListeners) {
          fn({ data: { type: 'error', message: 'Simulated ORT failure' } });
        }
        return;
      }
      for (const fn of this.messageListeners) {
        fn({ data: { type: 'progress', progress: 0.5 } });
      }
      const mask = new Uint8ClampedArray(320 * 320);
      mask.fill(200);
      for (const fn of this.messageListeners) {
        fn({
          data: {
            type: 'result',
            data: { mask, width: 320, height: 320 },
          },
        });
      }
    });
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe('bg-inference & bg-export', () => {
  it('clamps oversized images to <= 4096 px max edge and <= 16 MP on mobile while preserving desktop dimensions', () => {
    const mobileTall = resolveBgWorkingDimensions(6000, 4000, {
      isMobile: true,
      isIosSafari: true,
    });
    expect(mobileTall.wasClamped).toBe(true);
    expect(Math.max(mobileTall.width, mobileTall.height)).toBeLessThanOrEqual(
      MOBILE_EDIT_MAX_EDGE_PX,
    );
    expect(mobileTall.width * mobileTall.height).toBeLessThanOrEqual(IOS_MAX_CANVAS_PIXELS);

    // 4096 x 4096 fits exactly in 16 MP; 4096 x 4097 must be clamped
    const mobileEdge = resolveBgWorkingDimensions(4096, 4097, {
      isMobile: true,
      isIosSafari: true,
    });
    expect(mobileEdge.wasClamped).toBe(true);
    expect(mobileEdge.width * mobileEdge.height).toBeLessThanOrEqual(IOS_MAX_CANVAS_PIXELS);

    const desktopLarge = resolveBgWorkingDimensions(6000, 4000, {
      isMobile: false,
      isIosSafari: false,
    });
    expect(desktopLarge).toEqual({ width: 6000, height: 4000, wasClamped: false });
  });

  it('terminates the ephemeral inference Worker immediately after mask extraction', async () => {
    const workers: MockSegmentationWorker[] = [];
    const runner = createBgInferenceRunner({
      createWorker: () => {
        const w = new MockSegmentationWorker('success');
        workers.push(w);
        return w;
      },
      modelUrl: '/assets/u2netp.onnx',
      ortWasmUrl: '/assets/ort-wasm-simd-threaded.wasm',
    });

    const progressEvents: number[] = [];
    const rgba = new Uint8ClampedArray(4 * 4 * 4);
    rgba.fill(255);

    const result = await runner.segment({
      rgba,
      width: 4,
      height: 4,
      onProgress: (p) => progressEvents.push(p),
    });

    expect(result.width).toBe(320);
    expect(result.height).toBe(320);
    expect(result.mask.length).toBe(320 * 320);
    expect(result.mask[0]).toBe(200);
    expect(progressEvents).toContain(0.5);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated).toBe(true);
  });

  it('terminates the Worker immediately on cancel(), error, and dispose()', async () => {
    const hangWorkers: MockSegmentationWorker[] = [];
    const cancelRunner = createBgInferenceRunner({
      createWorker: () => {
        const w = new MockSegmentationWorker('hang');
        hangWorkers.push(w);
        return w;
      },
      modelUrl: '/assets/u2netp.onnx',
      ortWasmUrl: '/assets/ort-wasm-simd-threaded.wasm',
    });

    const rgba = new Uint8ClampedArray(16);
    const pending = cancelRunner.segment({ rgba, width: 2, height: 2 });
    cancelRunner.cancel();
    await expect(pending).rejects.toMatchObject({
      name: 'BgInferenceError',
      code: 'CANCELLED',
    });
    expect(hangWorkers[0]?.terminated).toBe(true);

    const errWorkers: MockSegmentationWorker[] = [];
    const errRunner = createBgInferenceRunner({
      createWorker: () => {
        const w = new MockSegmentationWorker('error');
        errWorkers.push(w);
        return w;
      },
      modelUrl: '/assets/u2netp.onnx',
      ortWasmUrl: '/assets/ort-wasm-simd-threaded.wasm',
    });

    await expect(errRunner.segment({ rgba, width: 2, height: 2 })).rejects.toBeInstanceOf(
      BgInferenceError,
    );
    expect(errWorkers[0]?.terminated).toBe(true);

    const disposeWorkers: MockSegmentationWorker[] = [];
    const disposeRunner = createBgInferenceRunner({
      createWorker: () => {
        const w = new MockSegmentationWorker('hang');
        disposeWorkers.push(w);
        return w;
      },
      modelUrl: '/assets/u2netp.onnx',
      ortWasmUrl: '/assets/ort-wasm-simd-threaded.wasm',
    });
    const pendingDispose = disposeRunner.segment({ rgba, width: 2, height: 2 });
    disposeRunner.dispose();
    await expect(pendingDispose).rejects.toMatchObject({
      name: 'BgInferenceError',
      code: 'CANCELLED',
    });
    expect(disposeWorkers[0]?.terminated).toBe(true);
  });

  it('exports EXIF-free PNG/JPEG output and immediately zeroes the export canvas', async () => {
    // Minimal valid 1x1 PNG bytes WITH a WebKit-style eXIf chunk injected after IHDR
    const minimalPngWithExif = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
      0x15, 0xc4, 0x89,
      // Injected 4-byte eXIf chunk ("MM\0*") + 4-byte dummy CRC
      0x00, 0x00, 0x00, 0x04, 0x65, 0x58, 0x49, 0x66, 0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00,
      0x00,
      // IDAT + IEND
      0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
      0xae, 0x42, 0x60, 0x82,
    ]);

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({
        createImageData: (w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4),
          width: w,
          height: h,
          colorSpace: 'srgb' as const,
        }),
        putImageData: vi.fn(),
      })),
      toBlob: vi.fn((cb: BlobCallback, mime?: string) => {
        cb(new Blob([minimalPngWithExif], { type: mime ?? 'image/png' }));
      }),
    };

    const result = await renderCutoutToBlob(
      { rgba: new Uint8ClampedArray([10, 20, 30, 255]), width: 1, height: 1 },
      {
        format: 'png',
        quality: 92,
        createCanvas: () => fakeCanvas,
      },
    );

    expect(result.mime).toBe('image/png');
    expect(result.bytes.byteLength).toBe(minimalPngWithExif.byteLength - 16);
    // Canvas must be zeroed immediately after encoding
    expect(fakeCanvas.width).toBe(0);
    expect(fakeCanvas.height).toBe(0);
    // Confirm zero EXIF / eXIf / tEXt metadata markers in exported PNG bytes
    const latin1 = new TextDecoder('latin1').decode(result.bytes);
    expect(latin1).not.toContain('Exif');
    expect(latin1).not.toContain('eXIf');
    expect(latin1).not.toContain('tEXt');
    expect(latin1).not.toContain('iTXt');

    // Also verify JPEG APP1 Exif segments injected by WebKit ImageIO are stripped
    const jpegWithExif = new Uint8Array([
      0xff, 0xd8,
      // APP1 Exif segment (length = 8: 2 len + 6 payload "Exif\0\0")
      0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      // SOS + minimal data + EOI
      0xff, 0xda, 0x00, 0x02, 0x00, 0xff, 0xd9,
    ]);
    const fakeJpegCanvas = {
      ...fakeCanvas,
      toBlob: vi.fn((cb: BlobCallback, mime?: string) => {
        cb(new Blob([jpegWithExif], { type: mime ?? 'image/jpeg' }));
      }),
    };
    const jpegResult = await renderCutoutToBlob(
      { rgba: new Uint8ClampedArray([10, 20, 30, 255]), width: 1, height: 1 },
      { format: 'jpeg', quality: 90, createCanvas: () => fakeJpegCanvas },
    );
    expect(Array.from(jpegResult.bytes.subarray(0, 2))).toEqual([0xff, 0xd8]);
    expect(new TextDecoder('latin1').decode(jpegResult.bytes)).not.toContain('Exif');
    expect(fakeJpegCanvas.width).toBe(0);
    expect(fakeJpegCanvas.height).toBe(0);
  });
});
