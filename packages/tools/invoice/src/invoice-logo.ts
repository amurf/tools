import { loadHtmlImage } from '@tools/core';

export const LOGO_MAX_WIDTH_PX = 640;
export const LOGO_MAX_HEIGHT_PX = 240;

export interface ProcessedLogoAsset {
  readonly bytes: Uint8Array;
  readonly mime: 'image/png';
  readonly width: number;
  readonly height: number;
}

export interface LogoImageSourceLike {
  readonly naturalWidth: number;
  readonly naturalHeight: number;
}

export interface LogoCanvasContextLike {
  drawImage(image: unknown, dx: number, dy: number, dWidth: number, dHeight: number): void;
}

export interface LogoCanvasLike {
  width: number;
  height: number;
  getContext(contextId: '2d'): LogoCanvasContextLike | null;
  toBlob(callback: (blob: Blob | null) => void, type?: string): void;
}

export interface ProcessLogoOptions {
  readonly maxWidth?: number;
  readonly maxHeight?: number;
  readonly loadImage?: (src: string) => Promise<LogoImageSourceLike>;
  readonly createCanvas?: () => LogoCanvasLike;
}

export function detectLogoMime(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  return null;
}

export function computeClampedLogoDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth: number = LOGO_MAX_WIDTH_PX,
  maxHeight: number = LOGO_MAX_HEIGHT_PX,
): { readonly width: number; readonly height: number } {
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: 1, height: 1 };
  }

  const scale = Math.min(1, maxWidth / naturalWidth, maxHeight / naturalHeight);
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

/**
 * Validates a PNG/JPEG logo file and re-encodes it via lazy `@tools/engine-image` as a clean,
 * EXIF/eXIf-free PNG at clamped dimensions, immediately zeroing canvas memory.
 */
export async function processLogoImage(
  file: Blob,
  options: ProcessLogoOptions = {},
): Promise<ProcessedLogoAsset> {
  const inputBytes = new Uint8Array(await file.arrayBuffer());
  const detectedMime = detectLogoMime(inputBytes);
  if (!detectedMime) {
    throw new Error('Logo must be a valid PNG or JPEG image.');
  }

  const { computeAspectFitDimensions, encodeCanvasToCleanImage } =
    await import('@tools/engine-image');
  const tempBlob = new Blob([inputBytes], { type: detectedMime });
  const tempUrl = URL.createObjectURL(tempBlob);
  const canvas = options.createCanvas ? options.createCanvas() : document.createElement('canvas');

  try {
    const image = options.loadImage
      ? await options.loadImage(tempUrl)
      : await loadHtmlImage(tempUrl);

    if (!image || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      throw new Error('Logo image has invalid dimensions.');
    }

    const { width, height } = computeAspectFitDimensions(
      image.naturalWidth,
      image.naturalHeight,
      options.maxWidth ?? LOGO_MAX_WIDTH_PX,
      options.maxHeight ?? LOGO_MAX_HEIGHT_PX,
    );

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context to re-encode logo.');
    }

    ctx.drawImage(image, 0, 0, width, height);

    try {
      const encoded = await encodeCanvasToCleanImage(canvas, { format: 'png' });
      return {
        bytes: encoded.bytes,
        mime: 'image/png',
        width,
        height,
      };
    } catch (error: unknown) {
      throw new Error('Could not re-encode logo as clean PNG.', { cause: error });
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    URL.revokeObjectURL(tempUrl);
  }
}
