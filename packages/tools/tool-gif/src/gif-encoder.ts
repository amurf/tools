export interface GifEncodeRequest {
  readonly width: number;
  readonly height: number;
  readonly frames: readonly Uint8ClampedArray[];
  readonly delayMs: number;
  readonly maxColors: number;
  readonly loop: boolean;
}

/**
 * Quantizes and LZW-encodes an RGBA frame sequence into a GIF89a binary buffer
 * using dynamically imported `gifenc` (pure JS, MIT, zero SharedArrayBuffer).
 */
export async function encodeRgbaFramesToGif(
  request: GifEncodeRequest,
  onProgress?: (progress: number) => void,
): Promise<Uint8Array> {
  const { width, height, frames, delayMs, maxColors, loop } = request;
  if (width <= 0 || height <= 0 || frames.length === 0) {
    throw new Error('GIF encoder requires non-empty frames and positive dimensions.');
  }

  const expectedByteLength = width * height * 4;
  const clampedColors = Math.max(2, Math.min(256, Math.round(maxColors)));
  const safeDelayMs = Math.max(20, Math.round(delayMs));
  const repeat = loop ? 0 : -1;

  const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
  const encoder = GIFEncoder();

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (!frame || frame.byteLength !== expectedByteLength) {
      throw new Error(`Frame ${i} has unexpected RGBA byte length.`);
    }

    const quantized = quantize(frame, clampedColors, { format: 'rgb565' });
    const palette = quantized.length > 0 ? quantized : ([[0, 0, 0]] as const);
    const indexed = applyPalette(frame, palette, 'rgb565');

    encoder.writeFrame(indexed, width, height, {
      palette,
      delay: safeDelayMs,
      repeat,
    });

    const pct = Math.min(100, Math.round(((i + 1) / frames.length) * 100));
    onProgress?.(pct);
  }

  encoder.finish();
  const raw = encoder.bytes();
  const standalone = new Uint8Array(raw.byteLength);
  standalone.set(raw);
  return standalone;
}
