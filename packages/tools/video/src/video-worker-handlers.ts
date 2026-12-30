import { clampNumber, isRecord } from '@tools/core';
import type * as MediabunnyNamespace from 'mediabunny';
import type {
  VideoInspectRequest,
  VideoInspectResult,
  VideoTranscodeRequest,
  VideoTranscodeWorkerResult,
} from './video-worker-protocol.ts';

export type MediabunnyModule = typeof MediabunnyNamespace;
export interface MediabunnyVideoTrackLike {
  getCodec(): Promise<string | null>;
  canDecode?: () => Promise<boolean>;
  getDisplayWidth(): Promise<number>;
  getDisplayHeight(): Promise<number>;
}
export interface MediabunnyAudioTrackLike {
  getCodec(): Promise<string | null>;
}
export interface MediabunnyInputLike {
  canRead(): Promise<boolean>;
  getPrimaryVideoTrack(): Promise<MediabunnyVideoTrackLike | null>;
  getPrimaryAudioTrack(): Promise<MediabunnyAudioTrackLike | null>;
  computeDuration(): Promise<number>;
  getFormat(): Promise<{ readonly name: string }>;
  getMetadataTags(): Promise<object>;
  dispose(): void;
}
export interface MediabunnyConversionLike {
  readonly isValid: boolean;
  readonly utilizedTracks: readonly { isVideoTrack(): boolean; isAudioTrack(): boolean }[];
  readonly discardedTracks: readonly {
    readonly track: { isVideoTrack(): boolean };
    readonly reason: string;
  }[];
  onProgress?: (progress: number, processedTime: number) => unknown;
  execute(): Promise<void>;
}

export interface MediabunnyLike<
  TFormat = unknown,
  TSource = unknown,
  TInput extends MediabunnyInputLike = MediabunnyInputLike,
  TTarget extends { readonly buffer: ArrayBuffer | null } = { readonly buffer: ArrayBuffer | null },
  TOutputFormat = unknown,
  TOutput = unknown,
  TQuality = unknown,
> {
  readonly MP4: TFormat;
  readonly QTFF: TFormat;
  readonly WEBM: TFormat;
  readonly MATROSKA: TFormat;
  readonly BlobSource: new (file: File) => TSource;
  readonly Input: new (options: { formats: TFormat[]; source: TSource }) => TInput;
  readonly BufferTarget: new () => TTarget;
  readonly Mp4OutputFormat: new (options: { fastStart: 'in-memory' }) => TOutputFormat;
  readonly Output: new (options: { format: TOutputFormat; target: TTarget }) => TOutput;
  readonly Quality: new (options: { bitrate: number; bitrateMode?: 'variable' }) => TQuality;
  readonly Conversion: {
    init(options: {
      input: TInput;
      output: TOutput;
      tracks: 'primary';
      trim: { start: number; end: number };
      copy: false;
      tags: Record<string, never>;
      showWarnings: false;
      video: {
        codec: VideoTranscodeRequest['videoCodec'];
        width: number;
        height: number;
        fit: 'contain';
        quality: TQuality;
        forceTranscode: boolean;
        allowTransformationMetadata: boolean;
      };
      audio:
        | { discard: true }
        | {
            codec: NonNullable<VideoTranscodeRequest['audioCodec']>;
            sampleRate?: number;
            quality: TQuality;
            forceTranscode: boolean;
          };
    }): Promise<MediabunnyConversionLike>;
  };
}

function countMetadataTags(tags: object): number {
  let count = 0;
  for (const [key, value] of Object.entries(tags) as readonly [string, unknown][]) {
    if (key === 'raw') {
      if (isRecord(value)) count += Object.keys(value).length;
    } else if (value !== undefined && value !== null && value !== '') {
      count += 1;
    }
  }
  return count;
}

function openVideoInput<
  F,
  S,
  I extends MediabunnyInputLike,
  T extends { readonly buffer: ArrayBuffer | null },
  OF,
  O,
  Q,
>(mb: MediabunnyLike<F, S, I, T, OF, O, Q>, file: File): I {
  return new mb.Input({
    formats: [mb.MP4, mb.QTFF, mb.WEBM, mb.MATROSKA],
    source: new mb.BlobSource(file),
  });
}

export async function handleInspect<
  F,
  S,
  I extends MediabunnyInputLike,
  T extends { readonly buffer: ArrayBuffer | null },
  OF,
  O,
  Q,
>(
  mb: MediabunnyLike<F, S, I, T, OF, O, Q>,
  request: VideoInspectRequest,
): Promise<VideoInspectResult> {
  const input = openVideoInput(mb, request.file);
  try {
    if (!(await input.canRead())) {
      throw new Error('Unsupported or unreadable video file. Use MP4, MOV, WebM, or MKV.');
    }
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) throw new Error('No video track found in this file.');

    const videoCodec = (await videoTrack.getCodec()) ?? null;
    if (typeof videoTrack.canDecode === 'function' && !(await videoTrack.canDecode())) {
      throw new Error(
        `Your browser cannot decode this video codec${videoCodec ? ` (${videoCodec})` : ''}. Try an H.264 MP4 or VP9 WebM video.`,
      );
    }

    const [duration, width, height, audioTrack, format, tags] = await Promise.all([
      input.computeDuration(),
      videoTrack.getDisplayWidth(),
      videoTrack.getDisplayHeight(),
      input.getPrimaryAudioTrack(),
      input.getFormat(),
      input.getMetadataTags().catch(() => ({})),
    ]);

    return {
      kind: 'inspected',
      duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
      width: Math.max(2, Math.round(width)),
      height: Math.max(2, Math.round(height)),
      videoCodec,
      hasAudio: audioTrack !== null,
      audioCodec: (audioTrack ? await audioTrack.getCodec() : null) ?? null,
      containerFormat: format.name.toLowerCase(),
      metadataTagCount: countMetadataTags(tags),
    };
  } finally {
    input.dispose();
  }
}

export async function handleTranscode<
  F,
  S,
  I extends MediabunnyInputLike,
  T extends { readonly buffer: ArrayBuffer | null },
  OF,
  O,
  Q,
>(
  mb: MediabunnyLike<F, S, I, T, OF, O, Q>,
  request: VideoTranscodeRequest,
  onProgress?: (pct: number) => void,
): Promise<VideoTranscodeWorkerResult> {
  const input = openVideoInput(mb, request.file);
  try {
    const target = new mb.BufferTarget();
    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });
    const conversion = await mb.Conversion.init({
      input,
      output,
      tracks: 'primary',
      trim: { start: request.startSec, end: request.endSec },
      copy: false,
      tags: {},
      showWarnings: false,
      video: {
        codec: request.videoCodec,
        width: request.width,
        height: request.height,
        fit: 'contain',
        quality: new mb.Quality({ bitrate: request.videoBitrateBps, bitrateMode: 'variable' }),
        forceTranscode: true,
        allowTransformationMetadata: false,
      },
      audio:
        request.muteAudio || !request.audioCodec
          ? { discard: true }
          : {
              codec: request.audioCodec,
              ...(request.audioCodec === 'opus' ? { sampleRate: 48_000 } : {}),
              quality: new mb.Quality({ bitrate: request.audioBitrateBps }),
              forceTranscode: true,
            },
    });

    if (!conversion.isValid || !conversion.utilizedTracks.some((t) => t.isVideoTrack())) {
      const videoReasons = conversion.discardedTracks
        .filter((d) => d.track.isVideoTrack())
        .map((d) => d.reason);
      const reasons = (
        videoReasons.length > 0 ? videoReasons : conversion.discardedTracks.map((d) => d.reason)
      ).join(', ');
      throw new Error(
        reasons
          ? `Unable to encode this video track in the current browser (${reasons}).`
          : 'Unable to encode this video with the selected settings.',
      );
    }

    let lastPct = -1;
    conversion.onProgress = (progress: number) => {
      const pct = clampNumber(Math.round(progress * 100), 0, 100);
      if (pct !== lastPct) {
        lastPct = pct;
        onProgress?.(pct);
      }
    };

    await conversion.execute();
    if (!target.buffer || target.buffer.byteLength === 0) {
      throw new Error('Video export produced an empty MP4 buffer.');
    }

    return {
      kind: 'transcoded',
      bytes: new Uint8Array(target.buffer),
      mime: 'video/mp4',
      width: request.width,
      height: request.height,
      duration: Math.max(0, request.endSec - request.startSec),
      audioIncluded: conversion.utilizedTracks.some((t) => t.isAudioTrack()),
    };
  } finally {
    input.dispose();
  }
}
