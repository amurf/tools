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

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  void (async () => {
    try {
      if (!isGifEncodeRequest(event.data)) {
        self.postMessage(
          { type: 'error', message: 'Invalid GIF encoder worker request.' },
          { transfer: [] },
        );
        return;
      }

      const output = await encodeRgbaFramesToGif(event.data, (progress) => {
        self.postMessage({ type: 'progress', progress }, { transfer: [] });
      });

      self.postMessage({ type: 'result', data: output }, { transfer: [output.buffer] });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'GIF encoding failed in worker.';
      self.postMessage({ type: 'error', message }, { transfer: [] });
    }
  })();
});
