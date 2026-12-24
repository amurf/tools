import { describe, expect, it, vi } from 'vite-plus/test';
import {
  WEBCODECS_UNSUPPORTED_NOTICE,
  detectWebCodecsCapabilities,
  type WebCodecsEnv,
} from './webcodecs-support.ts';

const FakeVideoDecoder = (): void => {};

describe('detectWebCodecsCapabilities', () => {
  it('returns unsupported notice when VideoDecoder or VideoEncoder is missing', async () => {
    const missingBoth = await detectWebCodecsCapabilities({
      VideoDecoder: undefined,
      VideoEncoder: undefined,
      AudioEncoder: undefined,
    });
    expect(missingBoth.supported).toBe(false);
    expect(missingBoth.videoDecodeSupported).toBe(false);
    expect(missingBoth.videoEncodeSupported).toBe(false);
    expect(missingBoth.audioEncodeSupported).toBe(false);
    expect(missingBoth.preferredVideoCodec).toBeNull();
    expect(missingBoth.preferredAudioCodec).toBeNull();
    expect(missingBoth.unsupportedReason).toBe(WEBCODECS_UNSUPPORTED_NOTICE);

    const missingEncoder = await detectWebCodecsCapabilities({
      VideoDecoder: FakeVideoDecoder,
      VideoEncoder: undefined,
      AudioEncoder: undefined,
    });
    expect(missingEncoder.supported).toBe(false);
    expect(missingEncoder.unsupportedReason).toBe(WEBCODECS_UNSUPPORTED_NOTICE);
  });

  it('prefers H.264/AVC video and AAC audio when both are supported', async () => {
    const env: WebCodecsEnv = {
      VideoDecoder: FakeVideoDecoder,
      VideoEncoder: {
        isConfigSupported: vi.fn(async (cfg: VideoEncoderConfig) => ({
          supported: cfg.codec.startsWith('avc1.'),
          config: cfg,
        })),
      },
      AudioEncoder: {
        isConfigSupported: vi.fn(async (cfg: AudioEncoderConfig) => ({
          supported: cfg.codec === 'mp4a.40.2',
          config: cfg,
        })),
      },
    };

    const caps = await detectWebCodecsCapabilities(env);
    expect(caps.supported).toBe(true);
    expect(caps.preferredVideoCodec).toBe('avc');
    expect(caps.audioEncodeSupported).toBe(true);
    expect(caps.preferredAudioCodec).toBe('aac');
    expect(caps.unsupportedReason).toBeNull();
  });

  it('allows clean video-only/mute fallback when AudioEncoder is absent (e.g. pre-26 Safari)', async () => {
    const env: WebCodecsEnv = {
      VideoDecoder: FakeVideoDecoder,
      VideoEncoder: {
        isConfigSupported: vi.fn(async (cfg: VideoEncoderConfig) => ({
          supported: cfg.codec.startsWith('avc1.'),
          config: cfg,
        })),
      },
      AudioEncoder: undefined,
    };

    const caps = await detectWebCodecsCapabilities(env);
    expect(caps.supported).toBe(true);
    expect(caps.preferredVideoCodec).toBe('avc');
    expect(caps.audioEncodeSupported).toBe(false);
    expect(caps.preferredAudioCodec).toBeNull();
  });

  it('falls back to Opus audio if AAC encoding is unsupported, or mute if neither is supported', async () => {
    const opusEnv: WebCodecsEnv = {
      VideoDecoder: FakeVideoDecoder,
      VideoEncoder: {
        isConfigSupported: vi.fn(async (cfg: VideoEncoderConfig) => ({
          supported: cfg.codec.startsWith('avc1.'),
          config: cfg,
        })),
      },
      AudioEncoder: {
        isConfigSupported: vi.fn(async (cfg: AudioEncoderConfig) => ({
          supported: cfg.codec === 'opus',
          config: cfg,
        })),
      },
    };

    const opusCaps = await detectWebCodecsCapabilities(opusEnv);
    expect(opusCaps.audioEncodeSupported).toBe(true);
    expect(opusCaps.preferredAudioCodec).toBe('opus');

    const noAudioEnv: WebCodecsEnv = {
      VideoDecoder: FakeVideoDecoder,
      VideoEncoder: {
        isConfigSupported: vi.fn(async (cfg: VideoEncoderConfig) => ({
          supported: cfg.codec.startsWith('avc1.'),
          config: cfg,
        })),
      },
      AudioEncoder: {
        isConfigSupported: vi.fn(async () => ({ supported: false })),
      },
    };
    const noAudioCaps = await detectWebCodecsCapabilities(noAudioEnv);
    expect(noAudioCaps.supported).toBe(true);
    expect(noAudioCaps.audioEncodeSupported).toBe(false);
    expect(noAudioCaps.preferredAudioCodec).toBeNull();
  });

  it('handles rejecting isConfigSupported probes cleanly without throwing', async () => {
    const env: WebCodecsEnv = {
      VideoDecoder: FakeVideoDecoder,
      VideoEncoder: {
        isConfigSupported: vi.fn(async () => {
          throw new Error('codec probe unavailable');
        }),
      },
      AudioEncoder: {
        isConfigSupported: vi.fn(async () => {
          throw new Error('audio probe unavailable');
        }),
      },
    };

    const caps = await detectWebCodecsCapabilities(env);
    expect(caps.supported).toBe(false);
    expect(caps.unsupportedReason).toBe(WEBCODECS_UNSUPPORTED_NOTICE);
  });

  it('never selects unplayable VP8-in-MP4 when only vp8 is supported', async () => {
    const env: WebCodecsEnv = {
      VideoDecoder: FakeVideoDecoder,
      VideoEncoder: {
        isConfigSupported: vi.fn(async (cfg: VideoEncoderConfig) => ({
          supported: cfg.codec === 'vp8',
          config: cfg,
        })),
      },
      AudioEncoder: {
        isConfigSupported: vi.fn(async () => ({ supported: true })),
      },
    };

    const caps = await detectWebCodecsCapabilities(env);
    expect(caps.supported).toBe(false);
    expect(caps.preferredVideoCodec).toBeNull();
  });
});
