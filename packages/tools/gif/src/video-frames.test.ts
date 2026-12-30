import { describe, expect, it, vi } from 'vite-plus/test';
import {
  buildStillFramesZip,
  captureStillFrame,
  loadVideoMetadata,
  releaseVideoElement,
  sampleVideoFramesRgba,
  seekVideoToTime,
  VideoFrameError,
  type VideoCanvasHandle,
  type VideoLoadableLike,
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

  it('resolves seekVideoToTime cleanly on timeout when readyState >= 2 (same decoded frame)', async () => {
    const listeners = new Map<string, Set<() => void>>();
    const video: VideoSourceLike = {
      duration: 5,
      videoWidth: 640,
      videoHeight: 360,
      readyState: 4,
      currentTime: 0,
      pause: vi.fn(),
      load: vi.fn(),
      removeAttribute: vi.fn(),
      addEventListener(type: string, listener: () => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type: string, listener: () => void) {
        listeners.get(type)?.delete(listener);
      },
    };

    await seekVideoToTime(video, 1.25, undefined, { timeoutMs: 20 });
    expect(video.currentTime).toBe(1.25);
    expect(listeners.get('seeked')?.size ?? 0).toBe(0);
    expect(listeners.get('error')?.size ?? 0).toBe(0);
  });

  it('rejects seekVideoToTime with SEEK_FAILED on timeout when readyState < 2', async () => {
    const listeners = new Map<string, Set<() => void>>();
    const video: VideoSourceLike = {
      duration: 5,
      videoWidth: 640,
      videoHeight: 360,
      readyState: 1,
      currentTime: 0,
      pause: vi.fn(),
      load: vi.fn(),
      removeAttribute: vi.fn(),
      addEventListener(type: string, listener: () => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type: string, listener: () => void) {
        listeners.get(type)?.delete(listener);
      },
    };

    await expect(seekVideoToTime(video, 1.25, undefined, { timeoutMs: 20 })).rejects.toMatchObject({
      name: 'VideoFrameError',
      code: 'SEEK_FAILED',
    });
    expect(listeners.get('seeked')?.size ?? 0).toBe(0);
    expect(listeners.get('error')?.size ?? 0).toBe(0);
  });
});

interface MockMediaElement extends VideoLoadableLike {
  emit(type: string): void;
  listenerCount(type: string): number;
}

function createMockMediaElement(opts: {
  duration: number;
  videoWidth: number;
  videoHeight: number;
  readyState: number;
  onLoad?: (el: MockMediaElement) => void;
  onCurrentTimeSet?: (val: number, el: MockMediaElement) => void;
}): MockMediaElement {
  const listeners = new Map<string, Set<() => void>>();
  let currentTimeValue = 0;
  const el: MockMediaElement = {
    muted: false,
    playsInline: false,
    preload: '',
    src: '',
    duration: opts.duration,
    videoWidth: opts.videoWidth,
    videoHeight: opts.videoHeight,
    readyState: opts.readyState,
    get currentTime() {
      return currentTimeValue;
    },
    set currentTime(val: number) {
      currentTimeValue = val;
      opts.onCurrentTimeSet?.(val, el);
    },
    pause: vi.fn(),
    load: vi.fn(() => {
      opts.onLoad?.(el);
    }),
    removeAttribute: vi.fn(),
    addEventListener(type: string, listener: () => void) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
    emit(type: string) {
      const set = listeners.get(type);
      if (!set) return;
      for (const fn of Array.from(set)) {
        fn();
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
  return el;
}

describe('loadVideoMetadata', () => {
  it('resolves on loadedmetadata with videoWidth/videoHeight > 0 even when readyState is HAVE_METADATA (1)', async () => {
    const el = createMockMediaElement({
      duration: 3.5,
      videoWidth: 1280,
      videoHeight: 720,
      readyState: 1,
      onLoad: (m) => {
        queueMicrotask(() => m.emit('loadedmetadata'));
      },
    });

    const meta = await loadVideoMetadata(el, 'blob:detached-safari', undefined, { timeoutMs: 50 });

    expect(meta).toEqual({ duration: 3.5, width: 1280, height: 720 });
    expect(el.listenerCount('loadedmetadata')).toBe(0);
    expect(el.listenerCount('loadeddata')).toBe(0);
    expect(el.listenerCount('error')).toBe(0);
  });

  it('rejects with UNSUPPORTED_VIDEO on metadata timeout and cleans up listeners', async () => {
    const el = createMockMediaElement({
      duration: 0,
      videoWidth: 0,
      videoHeight: 0,
      readyState: 0,
    });

    await expect(
      loadVideoMetadata(el, 'blob:stalled', undefined, {
        timeoutMs: 20,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof VideoFrameError && err.code === 'UNSUPPORTED_VIDEO',
    );
    expect(el.listenerCount('loadedmetadata')).toBe(0);
    expect(el.listenerCount('loadeddata')).toBe(0);
    expect(el.listenerCount('error')).toBe(0);
  });

  it('wires abort and error handling with listener cleanup into Infinity-duration WebM probe', async () => {
    const controller = new AbortController();
    const el = createMockMediaElement({
      duration: Number.POSITIVE_INFINITY,
      videoWidth: 320,
      videoHeight: 240,
      readyState: 1,
      onLoad: (m) => {
        queueMicrotask(() => m.emit('loadedmetadata'));
      },
      onCurrentTimeSet: () => {
        queueMicrotask(() => controller.abort());
      },
    });

    await expect(
      loadVideoMetadata(el, 'blob:inf-webm', controller.signal, {
        timeoutMs: 50,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof VideoFrameError && err.code === 'CANCELLED',
    );
    expect(el.listenerCount('durationchange')).toBe(0);
    expect(el.listenerCount('timeupdate')).toBe(0);
    expect(el.listenerCount('seeked')).toBe(0);
    expect(el.listenerCount('error')).toBe(0);
  });

  it('rejects with UNSUPPORTED_VIDEO when Infinity-duration probe times out and cleans up listeners', async () => {
    const el = createMockMediaElement({
      duration: Number.POSITIVE_INFINITY,
      videoWidth: 320,
      videoHeight: 240,
      readyState: 1,
      onLoad: (m) => {
        queueMicrotask(() => m.emit('loadedmetadata'));
      },
    });

    await expect(
      loadVideoMetadata(el, 'blob:inf-timeout', undefined, {
        timeoutMs: 25,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof VideoFrameError && err.code === 'UNSUPPORTED_VIDEO',
    );
    expect(el.listenerCount('durationchange')).toBe(0);
    expect(el.listenerCount('timeupdate')).toBe(0);
    expect(el.listenerCount('seeked')).toBe(0);
    expect(el.listenerCount('error')).toBe(0);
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

  it('captures EXIF-free PNG and JPEG still frames and immediately releases the canvas', async () => {
    const { video } = createFakeVideo(4, 640, 360);
    const capturedHandles: VideoCanvasHandle[] = [];
    const dirtyPng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
      0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x04, 0x65, 0x58, 0x49, 0x66, 0x4d, 0x4d, 0x00, 0x2a,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63,
      0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00,
      0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const dirtyJpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0xff, 0xda, 0x00,
      0x02, 0x00, 0xff, 0xd9,
    ]);

    const createCanvas = (initialW: number, initialH: number): VideoCanvasHandle => {
      let width = initialW;
      let height = initialH;
      const handle: VideoCanvasHandle = {
        getWidth: () => width,
        getHeight: () => height,
        drawVideo: vi.fn(),
        getRgba: (w, h) => new Uint8ClampedArray(w * h * 4),
        toBlob: async (mime) =>
          new Blob([mime === 'image/jpeg' ? dirtyJpeg : dirtyPng], { type: mime }),
        release: () => {
          width = 0;
          height = 0;
        },
      };
      capturedHandles.push(handle);
      return handle;
    };

    const pngStill = await captureStillFrame(video, {
      format: 'png',
      quality: 90,
      createCanvas,
    });
    expect(pngStill.mime).toBe('image/png');
    expect(pngStill.width).toBe(640);
    expect(pngStill.height).toBe(360);
    expect(pngStill.bytes.byteLength).toBe(dirtyPng.byteLength - 16);
    expect(new TextDecoder('latin1').decode(pngStill.bytes)).not.toContain('eXIf');

    const jpegStill = await captureStillFrame(video, {
      format: 'jpeg',
      quality: 90,
      createCanvas,
    });
    expect(jpegStill.mime).toBe('image/jpeg');
    expect(Array.from(jpegStill.bytes.subarray(0, 2))).toEqual([0xff, 0xd8]);
    expect(new TextDecoder('latin1').decode(jpegStill.bytes)).not.toContain('Exif');

    expect(capturedHandles).toHaveLength(2);
    for (const handle of capturedHandles) {
      expect(handle.getWidth()).toBe(0);
      expect(handle.getHeight()).toBe(0);
    }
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
