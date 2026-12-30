import {
  WorkerRunnerError,
  createEphemeralWorkerRunner,
  toExactArrayBuffer,
  type WorkerLike,
} from '@tools/core';
import type { VideoWorkerRequest, VideoWorkerResult } from './video-worker-protocol.ts';
import type { SupportedAudioCodec, SupportedVideoCodec } from './webcodecs-support.ts';

export type VideoEngineErrorCode =
  | 'UNSUPPORTED_BROWSER'
  | 'INVALID_INPUT'
  | 'TRANSCODE_FAILED'
  | 'CANCELLED';

export class VideoEngineError extends Error {
  readonly code: VideoEngineErrorCode;

  constructor(code: VideoEngineErrorCode, message: string) {
    super(message);
    this.name = 'VideoEngineError';
    this.code = code;
  }
}

export interface VideoMetadata {
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly videoCodec: string | null;
  readonly hasAudio: boolean;
  readonly audioCodec: string | null;
  readonly containerFormat: string;
  readonly metadataTagCount: number;
}

export interface VideoTranscodeOptions {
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
  readonly onProgress?: (progress: number) => void;
}

export interface VideoTranscodeResult {
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly duration: number;
  readonly audioIncluded: boolean;
}

export interface VideoEngine {
  readonly inspectVideo: (file: File) => Promise<VideoMetadata>;
  readonly transcodeVideo: (options: VideoTranscodeOptions) => Promise<VideoTranscodeResult>;
  readonly cancel: () => void;
  readonly dispose: () => void;
}

export interface CreateVideoEngineOptions {
  readonly createWorker?: () => WorkerLike;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseWorkerResult(data: unknown): VideoWorkerResult {
  if (!isRecord(data)) {
    throw new Error('Malformed video worker response.');
  }
  if (data.kind === 'inspected') {
    if (
      typeof data.duration !== 'number' ||
      typeof data.width !== 'number' ||
      typeof data.height !== 'number' ||
      typeof data.hasAudio !== 'boolean' ||
      typeof data.containerFormat !== 'string' ||
      typeof data.metadataTagCount !== 'number'
    ) {
      throw new Error('Malformed video inspection payload.');
    }
    return {
      kind: 'inspected',
      duration: data.duration,
      width: data.width,
      height: data.height,
      videoCodec: typeof data.videoCodec === 'string' ? data.videoCodec : null,
      hasAudio: data.hasAudio,
      audioCodec: typeof data.audioCodec === 'string' ? data.audioCodec : null,
      containerFormat: data.containerFormat,
      metadataTagCount: data.metadataTagCount,
    };
  }
  if (data.kind === 'transcoded') {
    if (
      !(data.bytes instanceof Uint8Array) ||
      typeof data.mime !== 'string' ||
      typeof data.width !== 'number' ||
      typeof data.height !== 'number' ||
      typeof data.duration !== 'number' ||
      typeof data.audioIncluded !== 'boolean'
    ) {
      throw new Error('Malformed video transcode payload.');
    }
    return {
      kind: 'transcoded',
      bytes: data.bytes,
      mime: data.mime,
      width: data.width,
      height: data.height,
      duration: data.duration,
      audioIncluded: data.audioIncluded,
    };
  }
  throw new Error('Unknown video worker response kind.');
}

function createDefaultWorker(): WorkerLike {
  return new Worker(new URL('./video.worker.ts', import.meta.url), {
    type: 'module',
  });
}

function wrapRunnerError(
  err: unknown,
  fallbackCode: Exclude<VideoEngineErrorCode, 'CANCELLED'>,
): VideoEngineError {
  if (err instanceof VideoEngineError) {
    return err;
  }
  if (err instanceof WorkerRunnerError) {
    if (err.code === 'WORKER_CANCELLED' || err.code === 'WORKER_DISPOSED') {
      return new VideoEngineError('CANCELLED', 'Video processing was cancelled.');
    }
    return new VideoEngineError(fallbackCode, err.message);
  }
  const message = err instanceof Error ? err.message : 'Video processing failed.';
  return new VideoEngineError(fallbackCode, message);
}

/**
 * Ephemeral Web Worker adapter for local video inspection & WebCodecs transcoding.
 * Guarantees immediate worker.terminate() on finish, cancel, error, or dispose.
 */
export function createVideoEngine(options: CreateVideoEngineOptions = {}): VideoEngine {
  const runner = createEphemeralWorkerRunner<VideoWorkerRequest, VideoWorkerResult>(
    options.createWorker ?? createDefaultWorker,
    parseWorkerResult,
  );

  return {
    async inspectVideo(file: File): Promise<VideoMetadata> {
      try {
        const response = await runner.run({ kind: 'inspect', file });
        if (response.kind !== 'inspected') {
          throw new VideoEngineError(
            'INVALID_INPUT',
            'Unexpected response while inspecting video.',
          );
        }
        return {
          duration: response.duration,
          width: response.width,
          height: response.height,
          videoCodec: response.videoCodec,
          hasAudio: response.hasAudio,
          audioCodec: response.audioCodec,
          containerFormat: response.containerFormat,
          metadataTagCount: response.metadataTagCount,
        };
      } catch (err) {
        throw wrapRunnerError(err, 'INVALID_INPUT');
      }
    },

    async transcodeVideo(transcodeOptions: VideoTranscodeOptions): Promise<VideoTranscodeResult> {
      try {
        const response = await runner.run(
          {
            kind: 'transcode',
            file: transcodeOptions.file,
            startSec: transcodeOptions.startSec,
            endSec: transcodeOptions.endSec,
            width: transcodeOptions.width,
            height: transcodeOptions.height,
            videoBitrateBps: transcodeOptions.videoBitrateBps,
            audioBitrateBps: transcodeOptions.audioBitrateBps,
            muteAudio: transcodeOptions.muteAudio,
            videoCodec: transcodeOptions.videoCodec,
            audioCodec: transcodeOptions.audioCodec,
          },
          {
            onProgress: transcodeOptions.onProgress,
          },
        );
        if (response.kind !== 'transcoded') {
          throw new VideoEngineError(
            'TRANSCODE_FAILED',
            'Unexpected response during video export.',
          );
        }
        const blob = new Blob([toExactArrayBuffer(response.bytes)], { type: response.mime });
        return {
          blob,
          bytes: response.bytes,
          mime: response.mime,
          width: response.width,
          height: response.height,
          duration: response.duration,
          audioIncluded: response.audioIncluded,
        };
      } catch (err) {
        throw wrapRunnerError(err, 'TRANSCODE_FAILED');
      }
    },

    cancel(): void {
      runner.cancel();
    },

    dispose(): void {
      runner.dispose();
    },
  };
}
