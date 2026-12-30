import { bindEphemeralWorkerHandler } from '@suite/core';
import { encodeRgbaFramesToGif, type GifEncodeRequest } from './gif-encoder.ts';

function isGifEncodeRequest(data: unknown): data is GifEncodeRequest {
  if (typeof data !== 'object' || data === null) return false;
  if (
    !('width' in data) ||
    typeof data.width !== 'number' ||
    !('height' in data) ||
    typeof data.height !== 'number' ||
    !('delayMs' in data) ||
    typeof data.delayMs !== 'number' ||
    !('maxColors' in data) ||
    typeof data.maxColors !== 'number' ||
    !('loop' in data) ||
    typeof data.loop !== 'boolean' ||
    !('frames' in data) ||
    !Array.isArray(data.frames)
  ) {
    return false;
  }
  return data.frames.every((frame) => frame instanceof Uint8ClampedArray);
}

bindEphemeralWorkerHandler<GifEncodeRequest, Uint8Array>({
  validate: isGifEncodeRequest,
  invalidRequestMessage: 'Invalid GIF encoder worker request.',
  defaultErrorMessage: 'GIF encoding failed in worker.',
  handle: async (req, ctx) => {
    const output = await encodeRgbaFramesToGif(req, ctx.reportProgress);
    return { data: output, transfer: [output.buffer] };
  },
});
