export const WEBCODECS_UNSUPPORTED_NOTICE =
  'Local video encoding is supported in Chrome, Safari 26+, and desktop Firefox.';

export type SupportedVideoCodec = 'avc' | 'vp9';
export type SupportedAudioCodec = 'aac' | 'opus';

interface EncoderStaticLike<TConfig> {
  readonly isConfigSupported?: (config: TConfig) => Promise<{ readonly supported?: boolean }>;
}

export interface WebCodecsEnv {
  readonly VideoDecoder?: unknown;
  readonly VideoEncoder?: EncoderStaticLike<VideoEncoderConfig>;
  readonly AudioEncoder?: EncoderStaticLike<AudioEncoderConfig>;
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

const VIDEO_CODEC_PROBES: readonly (readonly [SupportedVideoCodec, readonly string[]])[] = [
  ['avc', ['avc1.42001f', 'avc1.4d001f', 'avc1.640028', 'avc1.640033']],
  ['vp9', ['vp09.00.10.08']],
];

const AUDIO_CODEC_PROBES: readonly (readonly [SupportedAudioCodec, string])[] = [
  ['aac', 'mp4a.40.2'],
  ['opus', 'opus'],
];

const unsupportedCapabilities = (videoDecodeSupported: boolean): WebCodecsCapabilities => ({
  supported: false,
  videoDecodeSupported,
  videoEncodeSupported: false,
  audioEncodeSupported: false,
  preferredVideoCodec: null,
  preferredAudioCodec: null,
  unsupportedReason: WEBCODECS_UNSUPPORTED_NOTICE,
});

function getDefaultWebCodecsEnv(): WebCodecsEnv {
  return {
    VideoDecoder: typeof VideoDecoder !== 'undefined' ? VideoDecoder : undefined,
    VideoEncoder: typeof VideoEncoder !== 'undefined' ? VideoEncoder : undefined,
    AudioEncoder: typeof AudioEncoder !== 'undefined' ? AudioEncoder : undefined,
  };
}

async function probeVideoEncoder(
  encoder: EncoderStaticLike<VideoEncoderConfig> | undefined,
): Promise<SupportedVideoCodec | null> {
  if (typeof encoder?.isConfigSupported !== 'function') return null;
  for (const [codec, strings] of VIDEO_CODEC_PROBES) {
    for (const codecString of strings) {
      for (const hardwareAcceleration of ['no-preference', 'prefer-software'] as const) {
        try {
          const res = await encoder.isConfigSupported({
            codec: codecString,
            width: 640,
            height: 360,
            bitrate: 1_000_000,
            framerate: 30,
            hardwareAcceleration,
          });
          if (res.supported) return codec;
        } catch {
          // Try next codec candidate silently.
        }
      }
    }
  }
  return null;
}

async function probeAudioEncoder(
  encoder: EncoderStaticLike<AudioEncoderConfig> | undefined,
): Promise<SupportedAudioCodec | null> {
  if (typeof encoder?.isConfigSupported !== 'function') return null;
  for (const [codec, codecString] of AUDIO_CODEC_PROBES) {
    try {
      const res = await encoder.isConfigSupported({
        codec: codecString,
        sampleRate: 48_000,
        numberOfChannels: 2,
        bitrate: 128_000,
      });
      if (res.supported) return codec;
    } catch {
      // Try next audio codec silently.
    }
  }
  return null;
}

export async function detectWebCodecsCapabilities(
  env: WebCodecsEnv = getDefaultWebCodecsEnv(),
): Promise<WebCodecsCapabilities> {
  const videoDecodeSupported = typeof env.VideoDecoder === 'function';
  if (!videoDecodeSupported || !env.VideoEncoder) {
    return unsupportedCapabilities(videoDecodeSupported);
  }
  const preferredVideoCodec = await probeVideoEncoder(env.VideoEncoder);
  if (!preferredVideoCodec) return unsupportedCapabilities(videoDecodeSupported);

  const preferredAudioCodec = await probeAudioEncoder(env.AudioEncoder);
  return {
    supported: true,
    videoDecodeSupported: true,
    videoEncodeSupported: true,
    audioEncodeSupported: preferredAudioCodec !== null,
    preferredVideoCodec,
    preferredAudioCodec,
    unsupportedReason: null,
  };
}
