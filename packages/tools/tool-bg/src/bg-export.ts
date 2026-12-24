import {
  IOS_MAX_CANVAS_PIXELS,
  MOBILE_EDIT_MAX_EDGE_PX,
  loadHtmlImage,
  toExactArrayBuffer,
  type DeviceProfile,
} from '@suite/core';
import type { BgOutputFormat, CompositedCutout } from './matte-math.ts';

const PNG_METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

/**
 * Strips ancillary metadata chunks (`eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME`) from PNG bytes.
 * Required because WebKit/Safari ImageIO injects an `eXIf` chunk into `canvas.toBlob('image/png')`.
 */
export function stripPngMetadataChunks(bytes: Uint8Array): Uint8Array {
  if (
    bytes.length < 16 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return bytes;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  let strippedAny = false;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const totalChunkBytes = 12 + length;
    if (offset + totalChunkBytes > bytes.length) {
      return bytes;
    }
    const type = String.fromCharCode(
      bytes[offset + 4] ?? 0,
      bytes[offset + 5] ?? 0,
      bytes[offset + 6] ?? 0,
      bytes[offset + 7] ?? 0,
    );
    if (PNG_METADATA_CHUNKS.has(type)) {
      strippedAny = true;
    } else {
      kept.push(bytes.subarray(offset, offset + totalChunkBytes));
    }
    offset += totalChunkBytes;
    if (type === 'IEND') break;
  }

  if (!strippedAny) return bytes;

  let totalLength = 0;
  for (const part of kept) totalLength += part.byteLength;
  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of kept) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return out;
}

/**
 * Strips EXIF/XMP/IPTC/comment segments (`APP1`, `APP3`–`APP13`, `APP15`, `COM`) from JPEG bytes.
 * Required because WebKit/Safari ImageIO injects an `APP1 Exif` segment into `canvas.toBlob('image/jpeg')`.
 */
export function stripJpegMetadataSegments(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return bytes;
  }

  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  let strippedAny = false;

  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      kept.push(bytes.subarray(offset));
      break;
    }
    while (offset + 1 < bytes.length && bytes[offset + 1] === 0xff) {
      offset++;
    }
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xda || marker === 0xd9) {
      // SOS (start of entropy-coded image data) or EOI: preserve the remainder verbatim
      kept.push(bytes.subarray(offset));
      break;
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      kept.push(bytes.subarray(offset, offset + 2));
      offset += 2;
      continue;
    }
    if (offset + 4 > bytes.length) {
      return bytes;
    }
    const segLen = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    const totalLen = 2 + segLen;
    if (segLen < 2 || offset + totalLen > bytes.length) {
      return bytes;
    }
    const isStrippedMeta =
      marker === 0xe1 || (marker >= 0xe3 && marker <= 0xed) || marker === 0xef || marker === 0xfe;
    if (isStrippedMeta) {
      strippedAny = true;
    } else {
      kept.push(bytes.subarray(offset, offset + totalLen));
    }
    offset += totalLen;
  }

  if (!strippedAny) return bytes;

  let totalLength = 0;
  for (const part of kept) totalLength += part.byteLength;
  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of kept) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return out;
}

export interface WorkingDimensions {
  readonly width: number;
  readonly height: number;
  readonly wasClamped: boolean;
}

export interface DecodedBgImage {
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  readonly width: number;
  readonly height: number;
  readonly wasClamped: boolean;
  readonly rgba: Uint8ClampedArray;
}

export interface ExportCanvasContextLike {
  createImageData(width: number, height: number): ImageData;
  putImageData(imageData: ImageData, dx: number, dy: number): void;
}

export interface ExportCanvasLike {
  width: number;
  height: number;
  getContext(contextId: '2d'): ExportCanvasContextLike | null;
  toBlob(callback: BlobCallback, type?: string, quality?: number): void;
}

export interface RenderCutoutOptions {
  readonly format: BgOutputFormat;
  readonly quality: number;
  readonly createCanvas?: () => ExportCanvasLike;
}

export interface ExportedCutoutBlob {
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
}

/**
 * Clamps working output dimensions to `<= 4096 px` max edge and `<= 16 MP` on mobile devices
 * so iOS Safari and mobile browsers never hit fatal Canvas memory limits.
 */
export function resolveBgWorkingDimensions(
  naturalWidth: number,
  naturalHeight: number,
  device: DeviceProfile,
): WorkingDimensions {
  const safeW = Math.max(1, Math.round(naturalWidth));
  const safeH = Math.max(1, Math.round(naturalHeight));

  if (!device.isMobile && !device.isIosSafari) {
    return { width: safeW, height: safeH, wasClamped: false };
  }

  let scale = 1;
  const maxEdge = Math.max(safeW, safeH);
  if (maxEdge > MOBILE_EDIT_MAX_EDGE_PX) {
    scale = Math.min(scale, MOBILE_EDIT_MAX_EDGE_PX / maxEdge);
  }

  const pixels = safeW * safeH;
  if (pixels > IOS_MAX_CANVAS_PIXELS) {
    scale = Math.min(scale, Math.sqrt(IOS_MAX_CANVAS_PIXELS / pixels));
  }

  if (scale >= 1) {
    return { width: safeW, height: safeH, wasClamped: false };
  }

  const width = Math.max(1, Math.floor(safeW * scale));
  const height = Math.max(1, Math.floor(safeH * scale));
  return { width, height, wasClamped: true };
}

/**
 * Decodes an image Blob to working RGBA pixels using an immediately-released offscreen canvas.
 */
export async function decodeImageForBg(
  source: Blob,
  device: DeviceProfile,
): Promise<DecodedBgImage> {
  const objectUrl = URL.createObjectURL(source);
  const canvas = document.createElement('canvas');
  try {
    const img = await loadHtmlImage(objectUrl);
    if (!img) {
      throw new Error('Could not decode image.');
    }
    const naturalWidth = img.naturalWidth;
    const naturalHeight = img.naturalHeight;
    if (naturalWidth <= 0 || naturalHeight <= 0) {
      throw new Error('Decoded image has zero dimensions.');
    }

    const working = resolveBgWorkingDimensions(naturalWidth, naturalHeight, device);
    canvas.width = working.width;
    canvas.height = working.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable.');
    }
    ctx.clearRect(0, 0, working.width, working.height);
    ctx.drawImage(img, 0, 0, working.width, working.height);
    const imageData = ctx.getImageData(0, 0, working.width, working.height);

    return {
      naturalWidth,
      naturalHeight,
      width: working.width,
      height: working.height,
      wasClamped: working.wasClamped,
      rgba: new Uint8ClampedArray(imageData.data),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Encodes a composited RGBA cutout to EXIF-free PNG, JPEG, or WebP (via lazy `@suite/engine-image`).
 * Immediately zeroes any temporary Canvas (`width = 0; height = 0`) and disposes ephemeral codec Workers.
 */
export async function renderCutoutToBlob(
  cutout: CompositedCutout,
  options: RenderCutoutOptions,
): Promise<ExportedCutoutBlob> {
  if (options.format === 'webp') {
    const { createImageCodecRunner } = await import('@suite/engine-image');
    const runner = createImageCodecRunner();
    try {
      const encoded = await runner.encode({
        rgba: cutout.rgba,
        width: cutout.width,
        height: cutout.height,
        format: 'webp',
        quality: Math.max(20, Math.min(100, Math.round(options.quality))),
        allowNativeFallback: false,
      });
      return {
        blob: encoded.blob,
        bytes: encoded.bytes,
        mime: encoded.mime,
        width: encoded.width,
        height: encoded.height,
      };
    } finally {
      runner.dispose();
    }
  }

  const mime = options.format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const createCanvas = options.createCanvas ?? (() => document.createElement('canvas'));
  const canvas = createCanvas();

  try {
    canvas.width = cutout.width;
    canvas.height = cutout.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable for export.');
    }

    const imageData = ctx.createImageData(cutout.width, cutout.height);
    imageData.data.set(cutout.rgba);
    ctx.putImageData(imageData, 0, 0);

    const qualityNorm =
      options.format === 'jpeg' ? Math.max(0.2, Math.min(1, options.quality / 100)) : undefined;

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) {
            resolve(result);
          } else {
            reject(new Error(`Browser failed to encode ${options.format.toUpperCase()} cutout.`));
          }
        },
        mime,
        qualityNorm,
      );
    });

    const rawBytes = new Uint8Array(await blob.arrayBuffer());
    const cleanBytes =
      options.format === 'png'
        ? stripPngMetadataChunks(rawBytes)
        : stripJpegMetadataSegments(rawBytes);
    const resolvedMime = blob.type || mime;
    const cleanBlob =
      cleanBytes === rawBytes
        ? blob
        : new Blob([toExactArrayBuffer(cleanBytes)], { type: resolvedMime });
    return {
      blob: cleanBlob,
      bytes: cleanBytes,
      mime: resolvedMime,
      width: cutout.width,
      height: cutout.height,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
