import {
  bindEphemeralWorkerHandler,
  clampNumber,
  isRecord,
  type WorkerScopeLike,
} from '@tools/core';
import type { SupportedAudioCodec, SupportedVideoCodec } from './webcodecs-support.ts';

export interface VideoInspectRequest {
  readonly kind: 'inspect';
  readonly file: File;
}

export interface VideoTranscodeRequest {
  readonly kind: 'transcode';
  readonly file: File;
  readonly startSec: number;
  readonly endSec: number;
  readonly width: number;
  readonly height: number;
  readonly videoBitrateBps: number;
  readonly audioBitrateBps: number;
  readonly muteAudio: boolean;
  readonly videoCodec: SupportedVideoCodec;
  readonly audioCodec: SupportedAudioCodec | null;
}

export type VideoWorkerRequest = VideoInspectRequest | VideoTranscodeRequest;

export interface VideoInspectResult {
  readonly kind: 'inspected';
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly videoCodec: string | null;
  readonly hasAudio: boolean;
  readonly audioCodec: string | null;
  readonly containerFormat: string;
  readonly metadataTagCount: number;
}

export interface VideoTranscodeWorkerResult {
  readonly kind: 'transcoded';
  readonly bytes: Uint8Array;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly duration: number;
  readonly audioIncluded: boolean;
}

export type VideoWorkerResult = VideoInspectResult | VideoTranscodeWorkerResult;

export interface VideoBackendInputLike {
  canRead(): Promise<boolean>;
  getPrimaryVideoTrack(): Promise<{
    getCodec(): Promise<string | null>;
    canDecode?: () => Promise<boolean>;
    getDisplayWidth(): Promise<number>;
    getDisplayHeight(): Promise<number>;
  } | null>;
  getPrimaryAudioTrack(): Promise<{ getCodec(): Promise<string | null> } | null>;
  computeDuration(): Promise<number>;
  getFormat(): Promise<{ readonly name: string }>;
  getMetadataTags(): Promise<object>;
  dispose(): void;
}

export interface VideoBackendConversionResult {
  readonly isValid: boolean;
  readonly utilizedTracks: readonly { isVideoTrack(): boolean; isAudioTrack(): boolean }[];
  readonly discardedTracks: readonly {
    readonly track: { isVideoTrack(): boolean };
    readonly reason: string;
  }[];
  onProgress?: (progress: number) => unknown;
  execute(): Promise<void>;
  readonly getBuffer: () => ArrayBuffer | null;
}

export interface VideoBackendPort {
  readonly openInput: (file: File) => VideoBackendInputLike;
  readonly initConversion: (
    input: VideoBackendInputLike,
    request: VideoTranscodeRequest,
  ) => Promise<VideoBackendConversionResult>;
}

export function isVideoWorkerRequest(raw: unknown): raw is VideoWorkerRequest {
  if (!isRecord(raw) || !(raw.file instanceof File)) return false;
  if (raw.kind === 'inspect') return true;
  return (
    raw.kind === 'transcode' &&
    typeof raw.startSec === 'number' &&
    typeof raw.endSec === 'number' &&
    typeof raw.width === 'number' &&
    typeof raw.height === 'number' &&
    typeof raw.videoBitrateBps === 'number' &&
    typeof raw.audioBitrateBps === 'number' &&
    typeof raw.muteAudio === 'boolean' &&
    typeof raw.videoCodec === 'string' &&
    (raw.audioCodec === null || typeof raw.audioCodec === 'string')
  );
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

async function loadMediabunnyBackend(): Promise<VideoBackendPort> {
  const mb = await import('mediabunny');
  const rawInputs = new WeakMap<VideoBackendInputLike, InstanceType<typeof mb.Input>>();

  return {
    openInput(file) {
      const input = new mb.Input({
        formats: [mb.MP4, mb.QTFF, mb.WEBM, mb.MATROSKA],
        source: new mb.BlobSource(file),
      });
      rawInputs.set(input, input);
      return input;
    },
    async initConversion(input, request) {
      const rawInput = rawInputs.get(input);
      if (!rawInput) throw new Error('Invalid mediabunny input handle.');
      const target = new mb.BufferTarget();
      const output = new mb.Output({
        format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
        target,
      });
      const conversion = await mb.Conversion.init({
        input: rawInput,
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
      return {
        isValid: conversion.isValid,
        utilizedTracks: conversion.utilizedTracks,
        discardedTracks: conversion.discardedTracks,
        set onProgress(fn: ((progress: number) => unknown) | undefined) {
          conversion.onProgress = fn;
        },
        execute: () => conversion.execute(),
        getBuffer: () => target.buffer,
      };
    },
  };
}

async function handleInspect(
  backend: VideoBackendPort,
  request: VideoInspectRequest,
): Promise<VideoInspectResult> {
  const input = backend.openInput(request.file);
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

async function handleTranscode(
  backend: VideoBackendPort,
  request: VideoTranscodeRequest,
  onProgress?: (pct: number) => void,
): Promise<VideoTranscodeWorkerResult> {
  const input = backend.openInput(request.file);
  try {
    const conversion = await backend.initConversion(input, request);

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
    const buffer = conversion.getBuffer();
    if (!buffer || buffer.byteLength === 0) {
      throw new Error('Video export produced an empty MP4 buffer.');
    }

    return {
      kind: 'transcoded',
      bytes: new Uint8Array(buffer),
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

export function bindVideoWorker(options?: {
  readonly scope?: WorkerScopeLike;
  readonly loadBackend?: () => Promise<VideoBackendPort>;
}): void {
  const loadBackend = options?.loadBackend ?? loadMediabunnyBackend;
  bindEphemeralWorkerHandler<VideoWorkerRequest, VideoWorkerResult>({
    scope: options?.scope,
    validate: isVideoWorkerRequest,
    invalidRequestMessage: 'Invalid video worker request.',
    defaultErrorMessage: 'Video processing failed.',
    handle: async (payload, ctx) => {
      const backend = await loadBackend();
      if (payload.kind === 'inspect') return { data: await handleInspect(backend, payload) };
      const data = await handleTranscode(backend, payload, ctx.reportProgress);
      return { data, transfer: [data.bytes.buffer] };
    },
  });
}
