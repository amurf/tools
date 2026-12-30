import { bindEphemeralWorkerHandler, isRecord } from '@tools/core';
import { encodeRgbaFramesToGif, type GifEncodeRequest } from './gif-encoder.ts';

function isGifEncodeRequest(data: unknown): data is GifEncodeRequest {
  return (
    isRecord(data) &&
    typeof data.width === 'number' &&
    typeof data.height === 'number' &&
    typeof data.delayMs === 'number' &&
    typeof data.maxColors === 'number' &&
    typeof data.loop === 'boolean' &&
    Array.isArray(data.frames) &&
    data.frames.every((frame) => frame instanceof Uint8ClampedArray)
  );
}

bindEphemeralWorkerHandler<GifEncodeRequest, Uint8Array>({
  validate: isGifEncodeRequest,
  invalidRequestMessage: 'Invalid GIF encoder worker request.',
  defaultErrorMessage: 'GIF encoding failed in worker.',
  handle: async (req, ctx) => {
    const data = await encodeRgbaFramesToGif(req, ctx.reportProgress);
    return { data, transfer: [data.buffer] };
  },
});
