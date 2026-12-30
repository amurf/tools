import type { WorkerErrorEventLike, WorkerLike, WorkerMessageEventLike } from '@tools/core';
import { describe, expect, it, vi } from 'vite-plus/test';
import { VideoEngineError, createVideoEngine } from './video-engine.ts';

type CombinedWorkerListener = (event: WorkerMessageEventLike & WorkerErrorEventLike) => void;

class MockVideoWorker implements WorkerLike {
  private readonly messageListeners = new Set<CombinedWorkerListener>();
  private readonly errorListeners = new Set<CombinedWorkerListener>();
  readonly posted: unknown[] = [];
  terminated = false;
  readonly onPost?: (payload: unknown, worker: MockVideoWorker) => void;

  constructor(onPost?: (payload: unknown, worker: MockVideoWorker) => void) {
    this.onPost = onPost;
  }

  addEventListener(type: 'message', listener: (event: WorkerMessageEventLike) => void): void;
  addEventListener(type: 'error', listener: (event: WorkerErrorEventLike) => void): void;
  addEventListener(type: 'message' | 'error', listener: CombinedWorkerListener): void {
    if (type === 'message') {
      this.messageListeners.add(listener);
    } else {
      this.errorListeners.add(listener);
    }
  }

  removeEventListener(type: 'message', listener: (event: WorkerMessageEventLike) => void): void;
  removeEventListener(type: 'error', listener: (event: WorkerErrorEventLike) => void): void;
  removeEventListener(type: 'message' | 'error', listener: CombinedWorkerListener): void {
    if (type === 'message') {
      this.messageListeners.delete(listener);
    } else {
      this.errorListeners.delete(listener);
    }
  }

  postMessage(message: unknown, _transfer: Transferable[]): void {
    this.posted.push(message);
    this.onPost?.(message, this);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: unknown): void {
    for (const listener of this.messageListeners) {
      listener({ data });
    }
  }
}

describe('createVideoEngine', () => {
  it('inspects video metadata in an ephemeral worker and terminates it on finish', async () => {
    const workers: MockVideoWorker[] = [];
    const engine = createVideoEngine({
      createWorker: () => {
        const w = new MockVideoWorker((_msg, worker) => {
          queueMicrotask(() => {
            worker.emitMessage({
              type: 'result',
              data: {
                kind: 'inspected',
                duration: 12.5,
                width: 1920,
                height: 1080,
                videoCodec: 'avc',
                hasAudio: true,
                audioCodec: 'aac',
                containerFormat: 'mp4',
                metadataTagCount: 3,
              },
            });
          });
        });
        workers.push(w);
        return w;
      },
    });

    const file = new File([new Uint8Array([0, 0, 0, 16])], 'clip.mp4', { type: 'video/mp4' });
    const info = await engine.inspectVideo(file);

    expect(info.duration).toBe(12.5);
    expect(info.width).toBe(1920);
    expect(info.height).toBe(1080);
    expect(info.hasAudio).toBe(true);
    expect(info.metadataTagCount).toBe(3);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated).toBe(true);
  });

  it('reports transcode progress, returns MP4 output, and terminates worker on completion', async () => {
    const workers: MockVideoWorker[] = [];
    const progressValues: number[] = [];

    const engine = createVideoEngine({
      createWorker: () => {
        const w = new MockVideoWorker((_msg, worker) => {
          queueMicrotask(() => {
            worker.emitMessage({ type: 'progress', progress: 25 });
            worker.emitMessage({ type: 'progress', progress: 80 });
            const mp4Bytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);
            worker.emitMessage({
              type: 'result',
              data: {
                kind: 'transcoded',
                bytes: mp4Bytes,
                mime: 'video/mp4',
                width: 1280,
                height: 720,
                duration: 4.2,
                audioIncluded: false,
              },
            });
          });
        });
        workers.push(w);
        return w;
      },
    });

    const file = new File([new Uint8Array([1, 2, 3, 4])], 'clip.mp4', { type: 'video/mp4' });
    const result = await engine.transcodeVideo({
      file,
      startSec: 1.0,
      endSec: 5.2,
      width: 1280,
      height: 720,
      videoBitrateBps: 1_500_000,
      audioBitrateBps: 0,
      muteAudio: true,
      videoCodec: 'avc',
      audioCodec: null,
      onProgress: (p) => progressValues.push(p),
    });

    expect(progressValues).toEqual([25, 80]);
    expect(result.mime).toBe('video/mp4');
    expect(result.bytes.byteLength).toBe(8);
    expect(result.blob.type).toBe('video/mp4');
    expect(result.audioIncluded).toBe(false);
    expect(workers[0]?.terminated).toBe(true);
  });

  it('terminates the active worker immediately on cancel and rejects with CANCELLED', async () => {
    const workers: MockVideoWorker[] = [];
    const engine = createVideoEngine({
      createWorker: () => {
        const w = new MockVideoWorker();
        workers.push(w);
        return w;
      },
    });

    const file = new File([new Uint8Array([1, 2, 3])], 'clip.mp4', { type: 'video/mp4' });
    const pending = engine.transcodeVideo({
      file,
      startSec: 0,
      endSec: 5,
      width: 640,
      height: 360,
      videoBitrateBps: 800_000,
      audioBitrateBps: 0,
      muteAudio: true,
      videoCodec: 'avc',
      audioCodec: null,
    });

    engine.cancel();

    await expect(pending).rejects.toMatchObject({
      name: 'VideoEngineError',
      code: 'CANCELLED',
    });
    expect(workers[0]?.terminated).toBe(true);
  });

  it('terminates worker on dispose and wraps worker runtime failures into VideoEngineError', async () => {
    const workers: MockVideoWorker[] = [];
    const onErrorMock = vi.fn<(err: unknown) => void>();
    const engine = createVideoEngine({
      createWorker: () => {
        const w = new MockVideoWorker((_msg, worker) => {
          queueMicrotask(() => {
            worker.emitMessage({ type: 'error', message: 'Codec unsupported for input track' });
          });
        });
        workers.push(w);
        return w;
      },
    });

    const file = new File([new Uint8Array([1, 2, 3])], 'bad.mp4', { type: 'video/mp4' });
    try {
      await engine.inspectVideo(file);
    } catch (err) {
      onErrorMock(err);
    }

    expect(onErrorMock).toHaveBeenCalledTimes(1);
    const err = onErrorMock.mock.calls[0]?.[0];
    expect(err).toBeInstanceOf(VideoEngineError);
    if (!(err instanceof VideoEngineError)) {
      throw new Error('Expected VideoEngineError');
    }
    expect(err.code).toBe('INVALID_INPUT');
    expect(workers[0]?.terminated).toBe(true);

    // dispose() immediately terminates an active in-flight worker and rejects pending work as CANCELLED
    const disposeWorkers: MockVideoWorker[] = [];
    const disposeEngine = createVideoEngine({
      createWorker: () => {
        const w = new MockVideoWorker(() => {});
        disposeWorkers.push(w);
        return w;
      },
    });
    const pendingDispose = disposeEngine.inspectVideo(file);
    disposeEngine.dispose();
    await expect(pendingDispose).rejects.toMatchObject({
      name: 'VideoEngineError',
      code: 'CANCELLED',
    });
    expect(disposeWorkers[0]?.terminated).toBe(true);
  });
});
