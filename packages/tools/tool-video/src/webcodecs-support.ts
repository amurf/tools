export const WEBCODECS_UNSUPPORTED_NOTICE =
  'Requires WebCodecs (supported in Chrome, Safari 26+, and desktop Firefox).';

export type SupportedVideoCodec = 'avc' | 'vp9' | 'vp8';
export type SupportedAudioCodec = 'aac' | 'opus';

interface VideoEncoderStaticLike {
  readonly isConfigSupported?: (
    config: VideoEncoderConfig,
  ) => Promise<{ readonly supported?: boolean }>;
}

interface AudioEncoderStaticLike {
  readonly isConfigSupported?: (
    config: AudioEncoderConfig,
  ) => Promise<{ readonly supported?: boolean }>;
}

export interface WebCodecsEnv {
  readonly VideoDecoder?: unknown;
  readonly VideoEncoder?: VideoEncoderStaticLike;
  readonly AudioEncoder?: AudioEncoderStaticLike;
}

export interface WebCodecsCapabilities {
  readonly supported: boolean;
  readonly videoDecodeSupported: boolean;
  readonly videoEncodeSupported: boolean;
  readonly audioEncodeSupported: boolean;
  readonly preferredVideoCodec: SupportedVideoCodec | null;
  readonly preferredAudioCodec: SupportedAudioCodec | null;
  readonly unsupportedReason: string | null;
}

const VIDEO_CODEC_PROBES: readonly {
  readonly codec: SupportedVideoCodec;
  readonly codecStrings: readonly string[];
}[] = [
  { codec: 'avc', codecStrings: ['avc1.42001f', 'avc1.4d001f', 'avc1.640028'] },
  { codec: 'vp9', codecStrings: ['vp09.00.10.08'] },
  { codec: 'vp8', codecStrings: ['vp8'] },
];

const AUDIO_CODEC_PROBES: readonly {
  readonly codec: SupportedAudioCodec;
  readonly codecString: string;
}[] = [
  { codec: 'aac', codecString: 'mp4a.40.2' },
  { codec: 'opus', codecString: 'opus' },
];

function getDefaultWebCodecsEnv(): WebCodecsEnv {
  const g = globalThis as {
    readonly VideoDecoder?: unknown;
    readonly VideoEncoder?: VideoEncoderStaticLike;
    readonly AudioEncoder?: AudioEncoderStaticLike;
  };
  return {
    VideoDecoder: g.VideoDecoder,
    VideoEncoder: g.VideoEncoder,
    AudioEncoder: g.AudioEncoder,
  };
}

async function probeVideoEncoder(
  encoder: VideoEncoderStaticLike | undefined,
): Promise<SupportedVideoCodec | null> {
  if (!encoder || typeof encoder.isConfigSupported !== 'function') {
    return null;
  }

  for (const entry of VIDEO_CODEC_PROBES) {
    for (const codecString of entry.codecStrings) {
      for (const hardwareAcceleration of ['no-preference', 'prefer-software'] as const) {
        try {
          const result = await encoder.isConfigSupported({
            codec: codecString,
            width: 640,
            height: 360,
            bitrate: 1_000_000,
            framerate: 30,
            hardwareAcceleration,
          });
          if (result.supported) {
            return entry.codec;
          }
        } catch {
          // Try next codec candidate silently without console noise.
        }
      }
    }
  }

  return null;
}

async function probeAudioEncoder(
  encoder: AudioEncoderStaticLike | undefined,
): Promise<SupportedAudioCodec | null> {
  if (!encoder || typeof encoder.isConfigSupported !== 'function') {
    return null;
  }

  for (const entry of AUDIO_CODEC_PROBES) {
    try {
      const result = await encoder.isConfigSupported({
        codec: entry.codecString,
        sampleRate: 48_000,
        numberOfChannels: 2,
        bitrate: 128_000,
      });
      if (result.supported) {
        return entry.codec;
      }
    } catch {
      // Try next audio codec silently without console noise.
    }
  }

  return null;
}

/**
 * Runtime WebCodecs feature detection.
 * - Requires VideoDecoder + VideoEncoder support (never falls back to ffmpeg.wasm).
 * - Gracefully degrades to mute/video-only export when AudioEncoder is unavailable.
 */
export async function detectWebCodecsCapabilities(
  env?: WebCodecsEnv,
): Promise<WebCodecsCapabilities> {
  const target = env ?? getDefaultWebCodecsEnv();
  const videoDecodeSupported = typeof target.VideoDecoder === 'function';
  if (!videoDecodeSupported || !target.VideoEncoder) {
    return {
      supported: false,
      videoDecodeSupported,
      videoEncodeSupported: false,
      audioEncodeSupported: false,
      preferredVideoCodec: null,
      preferredAudioCodec: null,
      unsupportedReason: WEBCODECS_UNSUPPORTED_NOTICE,
    };
  }

  const preferredVideoCodec = await probeVideoEncoder(target.VideoEncoder);
  const videoEncodeSupported = preferredVideoCodec !== null;
  if (!videoEncodeSupported) {
    return {
      supported: false,
      videoDecodeSupported,
      videoEncodeSupported: false,
      audioEncodeSupported: false,
      preferredVideoCodec: null,
      preferredAudioCodec: null,
      unsupportedReason: WEBCODECS_UNSUPPORTED_NOTICE,
    };
  }

  const preferredAudioCodec = await probeAudioEncoder(target.AudioEncoder);
  const audioEncodeSupported = preferredAudioCodec !== null;

  return {
    supported: true,
    videoDecodeSupported: true,
    videoEncodeSupported: true,
    audioEncodeSupported,
    preferredVideoCodec,
    preferredAudioCodec,
    unsupportedReason: null,
  };
}
