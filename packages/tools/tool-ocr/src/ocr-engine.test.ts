/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vite-plus/test';
import type { WorkerErrorEventLike, WorkerLike, WorkerMessageEventLike } from '@suite/core';
import {
  isTesseractCoreModule,
  runTesseractLstmOcr,
  type TesseractCoreModule,
} from './ocr-core.ts';
import { createOcrRunner, OcrEngineError } from './ocr-runner.ts';

function encodeSyntheticPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = (crcTable[(c ^ (buf[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) {
      out[4 + i] = type.charCodeAt(i);
    }
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  };

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const scanlines = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    scanlines[y * (width * 4 + 1)] = 0;
    scanlines.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  const deflated = deflateSync(scanlines);
  const idat = new Uint8Array(deflated.buffer, deflated.byteOffset, deflated.byteLength);
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', new Uint8Array(0)),
  ];
  const totalLen = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const png = new Uint8Array(totalLen);
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.byteLength;
  }
  return png;
}

function buildTestWordPng(): Uint8Array {
  const w = 260;
  const h = 80;
  const rgba = new Uint8Array(w * h * 4).fill(255);
  const rect = (x0: number, y0: number, rw: number, rh: number): void => {
    for (let y = y0; y < y0 + rh; y++) {
      for (let x = x0; x < x0 + rw; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = 0;
        rgba[i + 1] = 0;
        rgba[i + 2] = 0;
        rgba[i + 3] = 255;
      }
    }
  };
  // Draw crisp block letters "TEST"
  rect(25, 18, 28, 6);
  rect(36, 18, 6, 44);
  rect(68, 18, 6, 44);
  rect(68, 18, 24, 6);
  rect(68, 37, 20, 6);
  rect(68, 56, 24, 6);
  rect(108, 18, 24, 6);
  rect(108, 18, 6, 22);
  rect(108, 37, 24, 6);
  rect(126, 37, 6, 25);
  rect(108, 56, 24, 6);
  rect(148, 18, 28, 6);
  rect(159, 18, 6, 44);
  return encodeSyntheticPng(w, h, rgba);
}

type AnyWorkerListener = (event: WorkerMessageEventLike & WorkerErrorEventLike) => void;

class MockWorker implements WorkerLike {
  terminated = false;
  postedPayloads: unknown[] = [];
  private readonly listeners = new Map<string, Set<AnyWorkerListener>>();
  private readonly responder: (worker: MockWorker, payload: unknown) => void;

  constructor(responder: (worker: MockWorker, payload: unknown) => void) {
    this.responder = responder;
  }

  addEventListener(type: 'message', listener: (event: WorkerMessageEventLike) => void): void;
  addEventListener(type: 'error', listener: (event: WorkerErrorEventLike) => void): void;
  addEventListener(
    type: 'message' | 'error',
    listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
  ): void {
    const bucket = this.listeners.get(type) ?? new Set<AnyWorkerListener>();
    bucket.add(listener);
    this.listeners.set(type, bucket);
  }

  removeEventListener(type: 'message', listener: (event: WorkerMessageEventLike) => void): void;
  removeEventListener(type: 'error', listener: (event: WorkerErrorEventLike) => void): void;
  removeEventListener(
    type: 'message' | 'error',
    listener: ((event: WorkerMessageEventLike) => void) | ((event: WorkerErrorEventLike) => void),
  ): void {
    this.listeners.get(type)?.delete(listener);
  }

  postMessage(message: unknown): void {
    this.postedPayloads.push(message);
    queueMicrotask(() => {
      if (!this.terminated) {
        this.responder(this, message);
      }
    });
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: unknown): void {
    const bucket = this.listeners.get('message');
    if (!bucket) return;
    for (const listener of bucket) {
      listener({ data });
    }
  }
}

describe('runTesseractLstmOcr', () => {
  it('initializes LSTM-only mode, writes traineddata, cleans up WASM heap & FS, and reports progress', async () => {
    const writes = new Map<string, Uint8Array>();
    const unlinked: string[] = [];
    const freed: number[] = [];
    const apiEvents: string[] = [];

    const fakeModule: TesseractCoreModule = {
      FS: {
        mkdir: vi.fn(),
        writeFile: (filePath, bytes) => {
          writes.set(filePath, bytes);
        },
        unlink: (filePath) => {
          unlinked.push(filePath);
        },
      },
      HEAPU8: new Uint8Array(64),
      _malloc: () => 4,
      _free: (ptr) => {
        freed.push(ptr);
      },
      TessBaseAPI: class {
        Init(datapath: string, lang: string, oem: number): number {
          apiEvents.push(`Init:${datapath}:${lang}:${oem}`);
          return 0;
        }
        SetImage(_ptr: number, w: number, h: number, bpp: number, stride: number): void {
          apiEvents.push(`SetImage:${w}x${h}:${bpp}:${stride}`);
        }
        SetImageFile(): void {
          apiEvents.push('SetImageFile');
        }
        SetSourceResolution(dpi: number): void {
          apiEvents.push(`DPI:${dpi}`);
        }
        Recognize(): number {
          apiEvents.push('Recognize');
          return 0;
        }
        GetUTF8Text(): string {
          return 'Sample receipt\n';
        }
        MeanTextConf(): number {
          return 91;
        }
        Clear(): void {
          apiEvents.push('Clear');
        }
        End(): void {
          apiEvents.push('End');
        }
      },
      destroy: () => {
        apiEvents.push('destroy');
      },
    };

    const progressValues: number[] = [];
    const result = await runTesseractLstmOcr({
      image: { kind: 'rgba', rgba: new Uint8ClampedArray(16), width: 2, height: 2 },
      wasmBinary: new Uint8Array([0, 97, 115, 109]),
      trainedData: new Uint8Array([1, 2, 3, 4]),
      dpi: 200,
      onProgress: (p) => progressValues.push(p),
      createCore: async (opts) => {
        opts.TesseractProgress?.(45);
        opts.TesseractProgress?.(100);
        return fakeModule;
      },
    });

    expect(result).toEqual({ text: 'Sample receipt\n', confidence: 91 });
    expect(progressValues).toEqual([45, 100]);
    expect(writes.has('/tessdata/eng.traineddata')).toBe(true);
    expect(freed).toEqual([4]);
    expect(unlinked).toContain('/tessdata/eng.traineddata');
    expect(apiEvents).toEqual([
      'Init:/tessdata:eng:1',
      'SetImage:2x2:4:8',
      'DPI:200',
      'Recognize',
      'Clear',
      'End',
      'destroy',
    ]);
  });

  const repoRoot = path.resolve(import.meta.dirname, '../../../..');
  const trainedDataPath = path.join(repoRoot, 'apps/web/public/assets/eng_fast.traineddata');
  const wasmPath = path.join(
    repoRoot,
    'packages/tools/tool-ocr/node_modules/tesseract.js-core/tesseract-core-lstm.wasm',
  );
  const hasOcrFixtures = existsSync(trainedDataPath) && existsSync(wasmPath);

  it.skipIf(!hasOcrFixtures)(
    'extracts exact expected text from a clean synthetic PNG fixture using real tesseract-core-lstm.wasm + eng_fast.traineddata',
    async () => {
      const coreModule = await import('tesseract.js-core/tesseract-core-lstm.js');
      const coreFactory = coreModule.default;
      const wasmBuf = readFileSync(wasmPath);
      const trainedBuf = readFileSync(trainedDataPath);
      const wasmBinary = new Uint8Array(wasmBuf.buffer, wasmBuf.byteOffset, wasmBuf.byteLength);
      const trainedData = new Uint8Array(
        trainedBuf.buffer,
        trainedBuf.byteOffset,
        trainedBuf.byteLength,
      );
      const pngBytes = buildTestWordPng();
      const progressEvents: number[] = [];

      const result = await runTesseractLstmOcr({
        image: { kind: 'encoded', bytes: pngBytes },
        wasmBinary,
        trainedData,
        dpi: 150,
        onProgress: (pct) => progressEvents.push(pct),
        createCore: async (opts) => {
          const mod = await coreFactory({
            wasmBinary: opts.wasmBinary,
            TesseractProgress: opts.TesseractProgress,
            print: opts.print,
            printErr: opts.printErr,
          });
          if (!isTesseractCoreModule(mod)) {
            throw new Error('Unexpected Tesseract core module shape');
          }
          return mod;
        },
      });

      expect(result.text.trim()).toBe('TEST');
      expect(result.confidence).toBeGreaterThanOrEqual(80);
      expect(progressEvents.length).toBeGreaterThan(0);
    },
    15_000,
  );
});

describe('createOcrRunner', () => {
  it('forwards progress, returns OCR output, and immediately terminates the ephemeral worker on completion', async () => {
    const workers: MockWorker[] = [];
    const runner = createOcrRunner({
      createWorker: () => {
        const worker = new MockWorker((w) => {
          w.emitMessage({ type: 'progress', progress: 42 });
          w.emitMessage({ type: 'result', data: { text: 'Hello OCR', confidence: 94 } });
        });
        workers.push(worker);
        return worker;
      },
    });

    const progresses: number[] = [];
    const result = await runner.recognizeRgba(
      { rgba: new Uint8ClampedArray(16), width: 2, height: 2 },
      { onProgress: (p) => progresses.push(p) },
    );

    expect(result).toEqual({ text: 'Hello OCR', confidence: 94 });
    expect(progresses).toEqual([42]);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated).toBe(true);
  });

  it('terminates the ephemeral worker immediately on cancel and AbortSignal', async () => {
    const workers: MockWorker[] = [];
    const runner = createOcrRunner({
      createWorker: () => {
        const worker = new MockWorker(() => {
          // Intentionally never finishes until cancelled
        });
        workers.push(worker);
        return worker;
      },
    });

    const controller = new AbortController();
    const pendingAbort = runner.recognizeRgba(
      { rgba: new Uint8ClampedArray(16), width: 2, height: 2 },
      { signal: controller.signal },
    );
    controller.abort();

    await expect(pendingAbort).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated).toBe(true);

    const pendingCancel = runner.recognizeRgba({
      rgba: new Uint8ClampedArray(16),
      width: 2,
      height: 2,
    });
    runner.cancel();

    await expect(pendingCancel).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(workers).toHaveLength(2);
    expect(workers[1]?.terminated).toBe(true);
  });

  it('classifies uncached offline asset errors as HEAVY_ASSET_UNAVAILABLE and terminates worker', async () => {
    const workers: MockWorker[] = [];
    const runner = createOcrRunner({
      createWorker: () => {
        const worker = new MockWorker((w) => {
          w.emitMessage({
            type: 'error',
            code: 'HEAVY_ASSET_UNAVAILABLE',
            message: 'Offline cache miss for /assets/eng_fast.traineddata',
          });
        });
        workers.push(worker);
        return worker;
      },
    });

    await expect(
      runner.recognizeRgba({ rgba: new Uint8ClampedArray(16), width: 2, height: 2 }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof OcrEngineError && err.code === 'HEAVY_ASSET_UNAVAILABLE',
    );
    expect(workers[0]?.terminated).toBe(true);
  });
});
