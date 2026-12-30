/// <reference lib="webworker" />

import { bindEphemeralWorkerHandler } from '@tools/core';
import { handleInspect, handleTranscode } from './video-worker-handlers.ts';
import type { VideoWorkerRequest, VideoWorkerResult } from './video-worker-protocol.ts';

function isVideoWorkerRequest(raw: unknown): raw is VideoWorkerRequest {
  if (typeof raw !== 'object' || raw === null || !('kind' in raw) || !('file' in raw)) {
    return false;
  }
  if (!(raw.file instanceof File)) return false;
  if (raw.kind === 'inspect') return true;
  if (raw.kind !== 'transcode') return false;
  return (
    'startSec' in raw &&
    typeof raw.startSec === 'number' &&
    'endSec' in raw &&
    typeof raw.endSec === 'number' &&
    'width' in raw &&
    typeof raw.width === 'number' &&
    'height' in raw &&
    typeof raw.height === 'number' &&
    'videoBitrateBps' in raw &&
    typeof raw.videoBitrateBps === 'number' &&
    'audioBitrateBps' in raw &&
    typeof raw.audioBitrateBps === 'number' &&
    'muteAudio' in raw &&
    typeof raw.muteAudio === 'boolean' &&
    'videoCodec' in raw &&
    typeof raw.videoCodec === 'string' &&
    'audioCodec' in raw &&
    (raw.audioCodec === null || typeof raw.audioCodec === 'string')
  );
}

bindEphemeralWorkerHandler<VideoWorkerRequest, VideoWorkerResult>({
  validate: isVideoWorkerRequest,
  invalidRequestMessage: 'Invalid video worker request.',
  defaultErrorMessage: 'Video processing failed.',
  handle: async (payload, ctx) => {
    // Strictly lazy dynamic import inside the ephemeral Worker (zero static Shell/Tool load).
    const mb = await import('mediabunny');
    if (payload.kind === 'inspect') {
      const result = await handleInspect(mb, payload);
      return { data: result };
    }

    const result = await handleTranscode(mb, payload, ctx.reportProgress);
    return { data: result, transfer: [result.bytes.buffer] };
  },
});
