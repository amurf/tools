import { createLoopbackWorker, type LoopbackWorker } from '@tools/core';
import { describe, expect, it, vi } from 'vite-plus/test';
import { VideoEngineError, createVideoEngine } from './video-engine.ts';
import {
  bindVideoWorker,
  isVideoWorkerRequest,
  type VideoBackendPort,
  type VideoTranscodeRequest,
} from './video-transcode.ts';

function createFakeBackend(
  opts: {
    readonly canDecodeVideo?: boolean;
    readonly videoCodec?: string;
    readonly conversionIsValid?: boolean;
    readonly utilizedHasVideo?: boolean;
    readonly utilizedHasAudio?: boolean;
    readonly discardedTracks?: readonly {
      readonly track: { readonly isVideoTrack: () => boolean };
      readonly reason: string;
    }[];
    readonly progressSteps?: readonly number[];
    readonly hangExecute?: boolean;
    readonly throwOnOpen?: string;
  } = {},
) {
  const capturedTranscodeReqs: VideoTranscodeRequest[] = [];
  const executeSpy = vi.fn(async (onProgress?: (p: number) => unknown) => {
    if (opts.hangExecute) {
      await new Promise(() => {});
    }
    for (const p of opts.progressSteps ?? []) onProgress?.(p);
  });
  const disposeSpy = vi.fn();

  const backend: VideoBackendPort = {
    openInput() {
      if (opts.throwOnOpen) throw new Error(opts.throwOnOpen);
      return {
        canRead: vi.fn(async () => true),
        getPrimaryVideoTrack: vi.fn(async () => ({
          getCodec: vi.fn(async () => opts.videoCodec ?? 'avc'),
          canDecode: vi.fn(async () => opts.canDecodeVideo ?? true),
          getDisplayWidth: vi.fn(async () => 1920),
          getDisplayHeight: vi.fn(async () => 1080),
        })),
        getPrimaryAudioTrack: vi.fn(async () => ({
          getCodec: vi.fn(async () => 'aac'),
        })),
        computeDuration: vi.fn(async () => 12.5),
        getFormat: vi.fn(async () => ({ name: 'Matroska' })),
        getMetadataTags: vi.fn(async () => ({ title: 'Demo', artist: 'Ash', comment: 'Test' })),
        dispose: disposeSpy,
      };
    },
    async initConversion(_input, request) {
      capturedTranscodeReqs.push(request);
      const utilizedTracks: { isVideoTrack: () => boolean; isAudioTrack: () => boolean }[] = [];
      if (opts.utilizedHasVideo ?? true) {
        utilizedTracks.push({ isVideoTrack: () => true, isAudioTrack: () => false });
      }
      if (opts.utilizedHasAudio ?? !request.muteAudio) {
        utilizedTracks.push({ isVideoTrack: () => false, isAudioTrack: () => true });
      }
      let progressHandler: ((p: number) => unknown) | undefined;
      return {
        isValid: opts.conversionIsValid ?? true,
        utilizedTracks,
        discardedTracks: opts.discardedTracks ?? [],
        set onProgress(fn: ((p: number) => unknown) | undefined) {
          progressHandler = fn;
        },
        execute: () => executeSpy(progressHandler),
        getBuffer: () => new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]).buffer,
      };
    },
  };

  return { backend, capturedTranscodeReqs, executeSpy, disposeSpy };
}

function makeEngine(backend: VideoBackendPort) {
  const workers: LoopbackWorker[] = [];
  const engine = createVideoEngine({
    createWorker: () => {
      const w = createLoopbackWorker((scope) =>
        bindVideoWorker({ scope, loadBackend: async () => backend }),
      );
      workers.push(w);
      return w;
    },
  });
  return { engine, workers };
}

describe('createVideoEngine + bindVideoWorker end-to-end loopback seam', () => {
  it('validates worker wire requests strictly', () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'clip.mp4', { type: 'video/mp4' });
    expect(isVideoWorkerRequest({ kind: 'inspect', file })).toBe(true);
    expect(isVideoWorkerRequest({ kind: 'inspect', file: 'not-a-file' })).toBe(false);
    expect(isVideoWorkerRequest({ kind: 'transcode', file })).toBe(false);
    expect(
      isVideoWorkerRequest({
        kind: 'transcode',
        file,
        startSec: 0,
        endSec: 5,
        width: 1280,
        height: 720,
        videoBitrateBps: 1_500_000,
        audioBitrateBps: 128_000,
        muteAudio: false,
        videoCodec: 'avc',
        audioCodec: 'opus',
      }),
    ).toBe(true);
  });

  it('inspects video metadata across the loopback worker, disposes input, and terminates worker on finish', async () => {
    const { backend, disposeSpy } = createFakeBackend();
    const { engine, workers } = makeEngine(backend);

    const file = new File([new Uint8Array([0, 0, 0, 16])], 'clip.mkv', {
      type: 'video/x-matroska',
    });
    const info = await engine.inspectVideo(file);

    expect(info.duration).toBe(12.5);
    expect(info.width).toBe(1920);
    expect(info.height).toBe(1080);
    expect(info.hasAudio).toBe(true);
    expect(info.containerFormat).toBe('matroska');
    expect(info.metadataTagCount).toBe(3);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.isTerminated()).toBe(true);
  });

  it('fails fast with INVALID_INPUT when videoTrack.canDecode() returns false', async () => {
    const { backend, disposeSpy } = createFakeBackend({
      canDecodeVideo: false,
      videoCodec: 'hevc',
    });
    const { engine, workers } = makeEngine(backend);

    const file = new File([new Uint8Array([1, 2, 3])], 'iphone.mov', { type: 'video/quicktime' });
    await expect(engine.inspectVideo(file)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof VideoEngineError &&
        err.code === 'INVALID_INPUT' &&
        /cannot decode this video codec \(hevc\)/i.test(err.message),
    );
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(workers[0]?.isTerminated()).toBe(true);
  });

  it('reports transcode progress, returns MP4 output, and terminates worker on completion', async () => {
    const { backend, capturedTranscodeReqs, executeSpy } = createFakeBackend({
      progressSteps: [0.25, 0.8],
      utilizedHasAudio: false,
    });
    const { engine, workers } = makeEngine(backend);
    const progressValues: number[] = [];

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
    expect(executeSpy).toHaveBeenCalledTimes(1);
    expect(capturedTranscodeReqs[0]?.muteAudio).toBe(true);
    expect(result.mime).toBe('video/mp4');
    expect(result.bytes.byteLength).toBe(8);
    expect(result.blob.type).toBe('video/mp4');
    expect(result.audioIncluded).toBe(false);
    expect(workers[0]?.isTerminated()).toBe(true);
  });

  it('refuses conversion and surfaces discard reason when video track is dropped', async () => {
    const { backend, executeSpy } = createFakeBackend({
      conversionIsValid: true,
      utilizedHasVideo: false,
      utilizedHasAudio: true,
      discardedTracks: [
        {
          track: { isVideoTrack: () => true },
          reason: 'unsupported_video_codec',
        },
      ],
    });
    const { engine } = makeEngine(backend);

    const file = new File([new Uint8Array([1, 2, 3])], 'clip.mkv', { type: 'video/x-matroska' });
    await expect(
      engine.transcodeVideo({
        file,
        startSec: 0,
        endSec: 5,
        width: 1280,
        height: 720,
        videoBitrateBps: 1_500_000,
        audioBitrateBps: 128_000,
        muteAudio: false,
        videoCodec: 'avc',
        audioCodec: 'opus',
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof VideoEngineError &&
        err.code === 'TRANSCODE_FAILED' &&
        /unsupported_video_codec/i.test(err.message),
    );
    expect(executeSpy).not.toHaveBeenCalled();
  });

  it('terminates the active worker immediately on cancel and dispose, rejecting with CANCELLED', async () => {
    const { backend } = createFakeBackend({ hangExecute: true });
    const { engine, workers } = makeEngine(backend);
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
    await expect(pending).rejects.toMatchObject({ name: 'VideoEngineError', code: 'CANCELLED' });
    expect(workers[0]?.isTerminated()).toBe(true);

    const { engine: disposeEngine, workers: disposeWorkers } = makeEngine(backend);
    const pendingDispose = disposeEngine.transcodeVideo({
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
    disposeEngine.dispose();
    await expect(pendingDispose).rejects.toBeInstanceOf(VideoEngineError);
    await expect(pendingDispose).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(disposeWorkers[0]?.isTerminated()).toBe(true);
  });
});
