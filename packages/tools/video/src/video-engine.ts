import {
  WorkerRunnerError,
  createEphemeralWorkerRunner,
  isRecord,
  toExactArrayBuffer,
  type WorkerLike,
} from '@tools/core';
import type {
  VideoInspectResult,
  VideoTranscodeRequest,
  VideoTranscodeWorkerResult,
  VideoWorkerRequest,
  VideoWorkerResult,
} from './video-worker-protocol.ts';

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

export type VideoMetadata = Omit<VideoInspectResult, 'kind'>;
export type VideoTranscodeOptions = Omit<VideoTranscodeRequest, 'kind'> & {
  readonly onProgress?: (progress: number) => void;
};
export type VideoTranscodeResult = Omit<VideoTranscodeWorkerResult, 'kind'> & {
  readonly blob: Blob;
};
export interface VideoEngine {
  readonly inspectVideo: (file: File) => Promise<VideoMetadata>;
  readonly transcodeVideo: (options: VideoTranscodeOptions) => Promise<VideoTranscodeResult>;
  readonly cancel: () => void;
  readonly dispose: () => void;
}
export interface CreateVideoEngineOptions {
  readonly createWorker?: () => WorkerLike;
}

function parseWorkerResult(data: unknown): VideoWorkerResult {
  if (!isRecord(data)) throw new Error('Malformed video worker response.');
  if (data.kind === 'inspected') {
    if (
      typeof data.duration === 'number' &&
      typeof data.width === 'number' &&
      typeof data.height === 'number' &&
      typeof data.hasAudio === 'boolean' &&
      typeof data.containerFormat === 'string' &&
      typeof data.metadataTagCount === 'number'
    ) {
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
    throw new Error('Malformed video inspection payload.');
  }
  if (data.kind === 'transcoded') {
    if (
      data.bytes instanceof Uint8Array &&
      typeof data.mime === 'string' &&
      typeof data.width === 'number' &&
      typeof data.height === 'number' &&
      typeof data.duration === 'number' &&
      typeof data.audioIncluded === 'boolean'
    ) {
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
    throw new Error('Malformed video transcode payload.');
  }
  throw new Error('Unknown video worker response kind.');
}

const createDefaultWorker = (): WorkerLike =>
  new Worker(new URL('./video.worker.ts', import.meta.url), { type: 'module' });

function wrapRunnerError(
  err: unknown,
  fallbackCode: Exclude<VideoEngineErrorCode, 'CANCELLED'>,
): VideoEngineError {
  if (err instanceof VideoEngineError) return err;
  if (err instanceof WorkerRunnerError) {
    return err.code === 'WORKER_CANCELLED' || err.code === 'WORKER_DISPOSED'
      ? new VideoEngineError('CANCELLED', 'Video processing was cancelled.')
      : new VideoEngineError(fallbackCode, err.message);
  }
  return new VideoEngineError(
    fallbackCode,
    err instanceof Error ? err.message : 'Video processing failed.',
  );
}

export function createVideoEngine(options: CreateVideoEngineOptions = {}): VideoEngine {
  const runner = createEphemeralWorkerRunner<VideoWorkerRequest, VideoWorkerResult>(
    options.createWorker ?? createDefaultWorker,
    parseWorkerResult,
  );
  return {
    async inspectVideo(file) {
      try {
        const res = await runner.run({ kind: 'inspect', file });
        if (res.kind !== 'inspected') {
          throw new VideoEngineError(
            'INVALID_INPUT',
            'Unexpected response while inspecting video.',
          );
        }
        const { kind: _kind, ...metadata } = res;
        return metadata;
      } catch (err) {
        throw wrapRunnerError(err, 'INVALID_INPUT');
      }
    },
    async transcodeVideo({ onProgress, ...req }) {
      try {
        const res = await runner.run({ kind: 'transcode', ...req }, { onProgress });
        if (res.kind !== 'transcoded') {
          throw new VideoEngineError(
            'TRANSCODE_FAILED',
            'Unexpected response during video export.',
          );
        }
        const { kind: _kind, ...out } = res;
        return { ...out, blob: new Blob([toExactArrayBuffer(out.bytes)], { type: out.mime }) };
      } catch (err) {
        throw wrapRunnerError(err, 'TRANSCODE_FAILED');
      }
    },
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
