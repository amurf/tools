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
export type CanvasClampOptions = {
  readonly isMobile?: boolean;
  readonly isIosSafari?: boolean;
  readonly maxEdgePx?: number | null;
  readonly maxPixels?: number | null;
};
export type ClampedDimensions = {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly wasClamped: boolean;
};
export type DecodedRgbaImage = {
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  readonly width: number;
  readonly height: number;
  readonly wasClamped: boolean;
  readonly rgba: Uint8ClampedArray;
};
export type DecodeImageToRgbaOptions = {
  readonly maxWidth?: number | null;
  readonly maxHeight?: number | null;
  readonly device?: DeviceProfile;
  readonly autoClampMobile?: boolean;
  readonly rejectOverIosCanvasLimit?: boolean;
};

const FORMAT_INFO: Readonly<Record<ImageCodecFormat, readonly [string, string]>> = {
  jpeg: ['image/jpeg', 'jpg'],
  png: ['image/png', 'png'],
  webp: ['image/webp', 'webp'],
};

export const imageFormatToMime = (format: ImageCodecFormat): string => FORMAT_INFO[format][0];
export const imageFormatToExtension = (format: ImageCodecFormat): string => FORMAT_INFO[format][1];

export function hasWebpSignature(b: Uint8Array): boolean {
  if (b.byteLength < 12) return false;
  const tag = (o: number): string =>
    String.fromCharCode(b[o] ?? 0, b[o + 1] ?? 0, b[o + 2] ?? 0, b[o + 3] ?? 0);
  return tag(0) === 'RIFF' && tag(8) === 'WEBP';
}

export function computeAspectFitDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxW?: number | null,
  maxH?: number | null,
): { readonly width: number; readonly height: number } {
  const [w, h] = [Math.max(1, naturalWidth), Math.max(1, naturalHeight)];
  const s = Math.min(1, maxW && maxW > 0 ? maxW / w : 1, maxH && maxH > 0 ? maxH / h : 1);
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

export function clampCanvasDimensions(
  naturalWidth: number,
  naturalHeight: number,
  opts: CanvasClampOptions = {},
): ClampedDimensions {
  const [sw, sh] = [Math.max(1, Math.round(naturalWidth)), Math.max(1, Math.round(naturalHeight))];
  const { isMobile, isIosSafari } = opts;
  const maxE =
    opts.maxEdgePx === undefined ? (isMobile ? MOBILE_EDIT_MAX_EDGE_PX : null) : opts.maxEdgePx;
  const maxP =
    opts.maxPixels === undefined
      ? isMobile || isIosSafari
        ? IOS_MAX_CANVAS_PIXELS
        : null
      : opts.maxPixels;
  const s = Math.min(
    1,
    maxE && maxE > 0 ? maxE / Math.max(sw, sh) : 1,
    maxP && maxP > 0 ? Math.sqrt(maxP / (sw * sh)) : 1,
  );
  if (s >= 1) return { width: sw, height: sh, scale: 1, wasClamped: false };

  let [width, height] = [Math.max(1, Math.floor(sw * s)), Math.max(1, Math.floor(sh * s))];
  if (maxE && maxE > 0) [width, height] = [Math.min(width, maxE), Math.min(height, maxE)];
  if (maxP && maxP > 0) {
    while (width * height > maxP && (width > 1 || height > 1)) {
      if (width >= height && width > 1) width -= 1;
      else height -= 1;
    }
  }
  return {
    width,
    height,
    scale: Math.min(width / sw, height / sh),
    wasClamped: width !== sw || height !== sh,
  };
}

export async function decodeImageToRgba(
  source: Blob,
  opts: DecodeImageToRgbaOptions = {},
): Promise<DecodedRgbaImage> {
  const url = URL.createObjectURL(source);
  try {
    const img = await loadHtmlImage(url);
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      throw new ImageEngineError('DECODE_FAILED', 'Could not decode image file.');
    }
    const { naturalWidth, naturalHeight } = img;
    const fit = computeAspectFitDimensions(
      naturalWidth,
      naturalHeight,
      opts.maxWidth,
      opts.maxHeight,
    );
    const shouldClamp = opts.autoClampMobile !== false;
    const { device } = opts;
    const isMobIos = Boolean(device && (device.isIosSafari || device.isMobile));
    if (
      !shouldClamp &&
      opts.rejectOverIosCanvasLimit &&
      isMobIos &&
      fit.width * fit.height > IOS_MAX_CANVAS_PIXELS
    ) {
      throw new ImageEngineError(
        'CANVAS_LIMIT_EXCEEDED',
        'Image exceeds iOS Safari 16 MP Canvas limit. Set a max width or height (e.g., 4096 px) to optimize safely.',
      );
    }

    const { width, height, wasClamped } =
      shouldClamp && device
        ? clampCanvasDimensions(fit.width, fit.height, device)
        : { ...fit, wasClamped: false };
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new ImageEngineError('DECODE_FAILED', 'Canvas 2D context unavailable.');
      ctx.drawImage(img, 0, 0, width, height);
      const { data: rgba } = ctx.getImageData(0, 0, width, height);
      return { naturalWidth, naturalHeight, width, height, wasClamped, rgba };
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}
