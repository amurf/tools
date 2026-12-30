import { clampNumber } from '@tools/core';

export interface GifEncodeRequest {
  readonly width: number;
  readonly height: number;
  readonly frames: readonly Uint8ClampedArray[];
  readonly delayMs: number;
  readonly maxColors: number;
  readonly loop: boolean;
}

export async function encodeRgbaFramesToGif(
  request: GifEncodeRequest,
  onProgress?: (progress: number) => void,
): Promise<Uint8Array> {
  const { width, height, frames, delayMs, maxColors, loop } = request;
  if (width <= 0 || height <= 0 || frames.length === 0) {
    throw new Error('GIF encoder requires non-empty frames and positive dimensions.');
  }

  const expectedBytes = width * height * 4;
  const clampedColors = clampNumber(Math.round(maxColors), 2, 256);
  const delay = Math.max(20, Math.round(delayMs));
  const repeat = loop ? 0 : -1;

  const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
  const encoder = GIFEncoder();

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (!frame || frame.byteLength !== expectedBytes) {
      throw new Error(`Frame ${i} has unexpected RGBA byte length.`);
    }
    const quantized = quantize(frame, clampedColors, { format: 'rgb565' });
    const palette = quantized.length > 0 ? quantized : ([[0, 0, 0]] as const);
    encoder.writeFrame(applyPalette(frame, palette, 'rgb565'), width, height, {
      palette,
      delay,
      repeat,
    });
    onProgress?.(Math.min(100, Math.round(((i + 1) / frames.length) * 100)));
  }

  encoder.finish();
  return new Uint8Array(encoder.bytes());
}
