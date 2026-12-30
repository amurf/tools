import {
  IOS_MAX_CANVAS_PIXELS,
  MOBILE_EDIT_MAX_EDGE_PX,
  loadHtmlImage,
  releaseCanvas,
  type DeviceProfile,
} from '@tools/core';

export { releaseCanvas };

export type ImageEngineErrorCode =
  | 'DECODE_FAILED'
  | 'CANVAS_LIMIT_EXCEEDED'
  | 'WASM_UNAVAILABLE'
  | 'ENCODE_FAILED'
  | 'CANCELLED';

export class ImageEngineError extends Error {
  readonly code: ImageEngineErrorCode;

  constructor(code: ImageEngineErrorCode, message: string) {
    super(message);
    this.name = 'ImageEngineError';
    this.code = code;
  }
}

export type ImageCodecFormat = 'jpeg' | 'png' | 'webp';

export interface CanvasClampOptions {
  readonly isMobile?: boolean;
  readonly isIosSafari?: boolean;
  /** Override max edge in pixels; pass `null` to disable edge clamping even on mobile. */
  readonly maxEdgePx?: number | null;
  /** Override max pixel area; pass `null` to disable pixel-area clamping even on iOS/mobile. */
  readonly maxPixels?: number | null;
}

export interface ClampedDimensions {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly wasClamped: boolean;
}

export interface DecodedRgbaImage {
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  readonly width: number;
  readonly height: number;
  readonly wasClamped: boolean;
  readonly rgba: Uint8ClampedArray;
}

const FORMAT_MIME_MAP: Readonly<Record<ImageCodecFormat, string>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const FORMAT_EXT_MAP: Readonly<Record<ImageCodecFormat, string>> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
};

export function imageFormatToMime(format: ImageCodecFormat): string {
  return FORMAT_MIME_MAP[format];
}

export function imageFormatToExtension(format: ImageCodecFormat): string {
  return FORMAT_EXT_MAP[format];
}

/**
 * Verifies genuine WebP container signature ("RIFF" .... "WEBP") to guard against
 * browsers (such as Safari canvas.toBlob) silently emitting PNG bytes.
 */
export function hasWebpSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  return (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

/**
 * Aspect-locked resize calculation that never upscales beyond natural dimensions.
 */
export function computeAspectFitDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth?: number | null,
  maxHeight?: number | null,
): { readonly width: number; readonly height: number } {
  const safeW = Math.max(1, naturalWidth);
  const safeH = Math.max(1, naturalHeight);
  const validMaxW = maxWidth && maxWidth > 0 ? maxWidth : safeW;
  const validMaxH = maxHeight && maxHeight > 0 ? maxHeight : safeH;
  const scale = Math.min(1, validMaxW / safeW, validMaxH / safeH);
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

/**
 * Clamps canvas dimensions to mobile max-edge (`4096px`) and iOS Safari 16 MP pixel ceilings
 * while preserving aspect ratio and never upscaling.
 */
export function clampCanvasDimensions(
  naturalWidth: number,
  naturalHeight: number,
  options: CanvasClampOptions = {},
): ClampedDimensions {
  const safeW = Math.max(1, Math.round(naturalWidth));
  const safeH = Math.max(1, Math.round(naturalHeight));

  const effectiveMaxEdge =
    options.maxEdgePx === undefined
      ? options.isMobile
        ? MOBILE_EDIT_MAX_EDGE_PX
        : null
      : options.maxEdgePx;

  const effectiveMaxPixels =
    options.maxPixels === undefined
      ? options.isMobile || options.isIosSafari
        ? IOS_MAX_CANVAS_PIXELS
        : null
      : options.maxPixels;

  let scale = 1;
  if (effectiveMaxEdge !== null && effectiveMaxEdge > 0) {
    const longestEdge = Math.max(safeW, safeH);
    if (longestEdge > effectiveMaxEdge) {
      scale = Math.min(scale, effectiveMaxEdge / longestEdge);
    }
  }
  if (effectiveMaxPixels !== null && effectiveMaxPixels > 0) {
    const area = safeW * safeH;
    if (area > effectiveMaxPixels) {
      scale = Math.min(scale, Math.sqrt(effectiveMaxPixels / area));
    }
  }

  if (scale >= 1) {
    return { width: safeW, height: safeH, scale: 1, wasClamped: false };
  }

  let width = Math.max(1, Math.floor(safeW * scale));
  let height = Math.max(1, Math.floor(safeH * scale));

  // Ensure rounding never exceeds maxEdge or maxPixels
  if (effectiveMaxEdge !== null && effectiveMaxEdge > 0) {
    width = Math.min(width, effectiveMaxEdge);
    height = Math.min(height, effectiveMaxEdge);
  }
  if (effectiveMaxPixels !== null && effectiveMaxPixels > 0) {
    while (width * height > effectiveMaxPixels) {
      if (width >= height && width > 1) width -= 1;
      else if (height > 1) height -= 1;
      else break;
    }
  }

  return {
    width,
    height,
    scale: Math.min(width / safeW, height / safeH),
    wasClamped: width !== safeW || height !== safeH,
  };
}

export interface DecodeImageToRgbaOptions {
  readonly maxWidth?: number | null;
  readonly maxHeight?: number | null;
  readonly device?: DeviceProfile;
  /** When true, automatically clamps oversized mobile canvases instead of throwing. Defaults to true. */
  readonly autoClampMobile?: boolean;
  /**
   * When true (with `autoClampMobile: false` and `device` provided), rejects images exceeding
   * the iOS Safari 16 MP Canvas ceiling BEFORE allocating the Canvas backing store.
   */
  readonly rejectOverIosCanvasLimit?: boolean;
}

/**
 * Decodes an image Blob onto a temporary Canvas at target dimensions (stripping EXIF/GPS),
 * extracts RGBA bytes, and immediately releases the Canvas backing store and ObjectURL.
 */
export async function decodeImageToRgba(
  source: Blob,
  options: DecodeImageToRgbaOptions = {},
): Promise<DecodedRgbaImage> {
  const url = URL.createObjectURL(source);
  try {
    const img = await loadHtmlImage(url);
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      throw new ImageEngineError('DECODE_FAILED', 'Could not decode image file.');
    }

    const fitted = computeAspectFitDimensions(
      img.naturalWidth,
      img.naturalHeight,
      options.maxWidth,
      options.maxHeight,
    );

    const shouldClamp = options.autoClampMobile !== false;
    if (
      !shouldClamp &&
      options.rejectOverIosCanvasLimit &&
      options.device &&
      (options.device.isIosSafari || options.device.isMobile) &&
      fitted.width * fitted.height > IOS_MAX_CANVAS_PIXELS
    ) {
      throw new ImageEngineError(
        'CANVAS_LIMIT_EXCEEDED',
        'Image exceeds iOS Safari 16 MP Canvas limit. Set a max width or height (e.g., 4096 px) to optimize safely.',
      );
    }

    const clamped =
      shouldClamp && options.device
        ? clampCanvasDimensions(fitted.width, fitted.height, {
            isMobile: options.device.isMobile,
            isIosSafari: options.device.isIosSafari,
          })
        : { width: fitted.width, height: fitted.height, scale: 1, wasClamped: false };

    const canvas = document.createElement('canvas');
    canvas.width = clamped.width;
    canvas.height = clamped.height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new ImageEngineError('DECODE_FAILED', 'Canvas 2D context unavailable.');
      }
      ctx.drawImage(img, 0, 0, clamped.width, clamped.height);
      const imageData = ctx.getImageData(0, 0, clamped.width, clamped.height);
      return {
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        width: clamped.width,
        height: clamped.height,
        wasClamped: clamped.wasClamped,
        rgba: imageData.data,
      };
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}
