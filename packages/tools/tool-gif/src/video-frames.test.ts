import { describe, expect, it, vi } from 'vite-plus/test';
import {
  buildStillFramesZip,
  captureStillFrame,
  releaseVideoElement,
  sampleVideoFramesRgba,
  seekVideoToTime,
  type VideoCanvasHandle,
  type VideoSourceLike,
} from './video-frames.ts';

function createFakeVideo(duration = 4, videoWidth = 640, videoHeight = 360) {
  let currentTime = 0;
  let src = 'blob:fake-video';
  const listeners = new Map<string, Set<() => void>>();

  const pause = vi.fn();
  const load = vi.fn();
  const removeAttribute = vi.fn((attr: string) => {
    if (attr === 'src') src = '';
  });

  const video: VideoSourceLike = {
    duration,
    videoWidth,
    videoHeight,
    readyState: 4,
    get currentTime() {
      return currentTime;
    },
    set currentTime(val: number) {
      currentTime = val;
      queueMicrotask(() => {
        for (const fn of listeners.get('seeked') ?? []) {
          fn();
        }
      });
    },
    pause,
    load,
    removeAttribute,
    addEventListener(type: string, listener: () => void) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
  };

  return { video, pause, load, removeAttribute, getSrc: () => src };
}

describe('seekVideoToTime and releaseVideoElement', () => {
  it('seeks sequentially and resolves immediately when already at target timestamp', async () => {
    const { video } = createFakeVideo(5);
    await seekVideoToTime(video, 0);
    expect(video.currentTime).toBe(0);

    await seekVideoToTime(video, 2.5);
    expect(video.currentTime).toBeCloseTo(2.5, 4);
  });

  it('aborts seeking when AbortSignal is cancelled', async () => {
    const { video } = createFakeVideo(5);
    const controller = new AbortController();
    controller.abort();

    await expect(seekVideoToTime(video, 1.5, controller.signal)).rejects.toThrow(/cancelled/i);
  });

  it('pauses, removes src attribute, and calls load() on video release', () => {
    const { video, pause, load, removeAttribute, getSrc } = createFakeVideo(5);
    releaseVideoElement(video);

    expect(pause).toHaveBeenCalledTimes(1);
    expect(removeAttribute).toHaveBeenCalledWith('src');
    expect(load).toHaveBeenCalledTimes(1);
    expect(getSrc()).toBe('');
  });
});

describe('sampleVideoFramesRgba and captureStillFrame canvas cleanup', () => {
  it('samples frames sequentially on one reused canvas and releases canvas on finish', async () => {
    const { video } = createFakeVideo(4, 320, 180);
    const createdCanvases: VideoCanvasHandle[] = [];

    const createCanvas = (initialW: number, initialH: number): VideoCanvasHandle => {
      let width = initialW;
      let height = initialH;
      const handle: VideoCanvasHandle = {
        getWidth: () => width,
        getHeight: () => height,
        drawVideo: vi.fn(),
        getRgba: (w, h) => new Uint8ClampedArray(w * h * 4).fill(180),
        toBlob: async () => new Blob(),
        release: () => {
          width = 0;
          height = 0;
        },
      };
      createdCanvases.push(handle);
      return handle;
    };

    const progressMarks: number[] = [];
    const frames = await sampleVideoFramesRgba(video, [0, 0.5, 1.0], 160, 90, {
      createCanvas,
      onProgress: (p) => progressMarks.push(p),
    });

    expect(frames).toHaveLength(3);
    expect(frames[0]?.byteLength).toBe(160 * 90 * 4);
    expect(progressMarks).toEqual([33, 67, 100]);
    expect(createdCanvases).toHaveLength(1);
    expect(createdCanvases[0]?.getWidth()).toBe(0);
    expect(createdCanvases[0]?.getHeight()).toBe(0);
  });

  it('captures an EXIF-free PNG/JPEG still frame and immediately releases the canvas', async () => {
    const { video } = createFakeVideo(4, 640, 360);
    const capturedHandles: VideoCanvasHandle[] = [];
    const pngSignature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    const createCanvas = (initialW: number, initialH: number): VideoCanvasHandle => {
      let width = initialW;
      let height = initialH;
      const handle: VideoCanvasHandle = {
        getWidth: () => width,
        getHeight: () => height,
        drawVideo: vi.fn(),
        getRgba: (w, h) => new Uint8ClampedArray(w * h * 4),
        toBlob: async (mime) => new Blob([pngSignature], { type: mime }),
        release: () => {
          width = 0;
          height = 0;
        },
      };
      capturedHandles.push(handle);
      return handle;
    };

    const still = await captureStillFrame(video, {
      format: 'png',
      quality: 90,
      createCanvas,
    });

    expect(still.mime).toBe('image/png');
    expect(still.width).toBe(640);
    expect(still.height).toBe(360);
    expect(still.bytes.subarray(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(capturedHandles).toHaveLength(1);
    expect(capturedHandles[0]?.getWidth()).toBe(0);
    expect(capturedHandles[0]?.getHeight()).toBe(0);
  });

  it('bundles multi-frame captures into a valid PK ZIP archive via lazy client-zip', async () => {
    const zipBlob = await buildStillFramesZip([
      {
        filename: 'demo-frame-0.00s.png',
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      },
      {
        filename: 'demo-frame-1.00s.png',
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      },
    ]);

    const zipBytes = new Uint8Array(await zipBlob.arrayBuffer());
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);
  });
});
