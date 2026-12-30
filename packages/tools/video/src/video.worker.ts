/// <reference lib="webworker" />

import { bindEphemeralWorkerHandler, isRecord } from '@tools/core';
import { handleInspect, handleTranscode } from './video-worker-handlers.ts';
import type { VideoWorkerRequest, VideoWorkerResult } from './video-worker-protocol.ts';

function isVideoWorkerRequest(raw: unknown): raw is VideoWorkerRequest {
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

bindEphemeralWorkerHandler<VideoWorkerRequest, VideoWorkerResult>({
  validate: isVideoWorkerRequest,
  invalidRequestMessage: 'Invalid video worker request.',
  defaultErrorMessage: 'Video processing failed.',
  handle: async (payload, ctx) => {
    const mb = await import('mediabunny');
    if (payload.kind === 'inspect') return { data: await handleInspect(mb, payload) };
    const data = await handleTranscode(mb, payload, ctx.reportProgress);
    return { data, transfer: [data.bytes.buffer] };
  },
});
