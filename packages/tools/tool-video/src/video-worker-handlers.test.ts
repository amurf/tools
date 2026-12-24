import { describe, expect, it, vi } from 'vite-plus/test';
import { handleInspect, handleTranscode, type MediabunnyLike } from './video-worker-handlers.ts';

interface CapturedInitOptions {
  readonly audio?: {
    readonly codec?: string;
    readonly sampleRate?: number;
  };
}

function createFakeMediabunny(opts: {
  canDecodeVideo?: boolean;
  videoCodec?: string;
  conversionIsValid?: boolean;
  utilizedHasVideo?: boolean;
  utilizedHasAudio?: boolean;
  discardedTracks?: readonly {
    readonly track: { readonly isVideoTrack: () => boolean };
    readonly reason: string;
  }[];
}) {
  const capturedFormats: unknown[][] = [];
  const capturedInitOptions: CapturedInitOptions[] = [];
  const executeSpy = vi.fn(async () => {});
  const disposeSpy = vi.fn();

  const MP4 = { name: 'mp4' };
  const QTFF = { name: 'qtff' };
  const WEBM = { name: 'webm' };
  const MATROSKA = { name: 'matroska' };

  class MockBlobSource {
    readonly file: File;
    constructor(file: File) {
      this.file = file;
    }
  }

  class MockInput {
    constructor(cfg: { formats: unknown[] }) {
      capturedFormats.push(cfg.formats);
    }
    canRead = vi.fn(async () => true);
    getPrimaryVideoTrack = vi.fn(async () => ({
      getCodec: vi.fn(async () => opts.videoCodec ?? 'hevc'),
      canDecode: vi.fn(async () => opts.canDecodeVideo ?? true),
      getDisplayWidth: vi.fn(async () => 1920),
      getDisplayHeight: vi.fn(async () => 1080),
    }));
    getPrimaryAudioTrack = vi.fn(async () => ({
      getCodec: vi.fn(async () => 'aac'),
    }));
    computeDuration = vi.fn(async () => 10);
    getFormat = vi.fn(async () => ({ name: 'Matroska' }));
    getMetadataTags = vi.fn(async () => ({}));
    dispose = disposeSpy;
  }

  class MockBufferTarget {
    readonly buffer = new Uint8Array([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70]).buffer;
  }

  class MockOutput {
    readonly opts: unknown;
    constructor(init: unknown) {
      this.opts = init;
    }
  }

  class MockMp4OutputFormat {
    readonly opts: unknown;
    constructor(init: unknown) {
      this.opts = init;
    }
  }

  class MockQuality {
    readonly cfg: unknown;
    constructor(cfg: unknown) {
      this.cfg = cfg;
    }
  }

  const Conversion = {
    init: vi.fn(
      async (initOpts: { audio?: { codec?: string; sampleRate?: number; discard?: true } }) => {
        capturedInitOptions.push({ audio: initOpts.audio });
        const utilizedTracks: { isVideoTrack: () => boolean; isAudioTrack: () => boolean }[] = [];
        if (opts.utilizedHasVideo ?? true) {
          utilizedTracks.push({ isVideoTrack: () => true, isAudioTrack: () => false });
        }
        if (opts.utilizedHasAudio ?? true) {
          utilizedTracks.push({ isVideoTrack: () => false, isAudioTrack: () => true });
        }
        return {
          isValid: opts.conversionIsValid ?? true,
          utilizedTracks,
          discardedTracks: opts.discardedTracks ?? [],
          onProgress: undefined,
          execute: executeSpy,
        };
      },
    ),
  };

  const mb: MediabunnyLike<
    { name: string },
    MockBlobSource,
    MockInput,
    MockBufferTarget,
    MockMp4OutputFormat,
    MockOutput,
    MockQuality
  > = {
    MP4,
    QTFF,
    WEBM,
    MATROSKA,
    BlobSource: MockBlobSource,
    Input: MockInput,
    BufferTarget: MockBufferTarget,
    Output: MockOutput,
    Mp4OutputFormat: MockMp4OutputFormat,
    Quality: MockQuality,
    Conversion,
  };

  return { mb, MATROSKA, capturedFormats, capturedInitOptions, executeSpy, disposeSpy };
}

describe('video worker handlers', () => {
  it('registers MATROSKA format and fails fast when videoTrack.canDecode() returns false', async () => {
    const { mb, MATROSKA, capturedFormats, disposeSpy } = createFakeMediabunny({
      canDecodeVideo: false,
      videoCodec: 'hevc',
    });

    const file = new File([new Uint8Array([1, 2, 3])], 'iphone.mov', { type: 'video/quicktime' });
    await expect(handleInspect(mb, { kind: 'inspect', file })).rejects.toThrow(
      /cannot decode this video codec \(hevc\)/i,
    );
    expect(capturedFormats[0]).toContain(MATROSKA);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });

  it('refuses to execute conversion and surfaces discard reason when video track is dropped (prevents black audio-only MP4)', async () => {
    const { mb, executeSpy } = createFakeMediabunny({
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

    const file = new File([new Uint8Array([1, 2, 3])], 'clip.mkv', { type: 'video/x-matroska' });
    await expect(
      handleTranscode(mb, {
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
    ).rejects.toThrow(/unsupported_video_codec/i);
    expect(executeSpy).not.toHaveBeenCalled();
  });

  it('passes sampleRate: 48_000 for Opus audio encoding and includes MATROSKA input format', async () => {
    const { mb, MATROSKA, capturedFormats, capturedInitOptions, executeSpy } = createFakeMediabunny(
      {
        conversionIsValid: true,
        utilizedHasVideo: true,
        utilizedHasAudio: true,
      },
    );

    const file = new File([new Uint8Array([1, 2, 3])], 'clip.mkv', { type: 'video/x-matroska' });
    const result = await handleTranscode(mb, {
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
    });

    expect(result.audioIncluded).toBe(true);
    expect(executeSpy).toHaveBeenCalledTimes(1);
    expect(capturedFormats[0]).toContain(MATROSKA);
    const initCfg = capturedInitOptions[0];
    expect(initCfg?.audio?.codec).toBe('opus');
    expect(initCfg?.audio?.sampleRate).toBe(48_000);
  });
});
