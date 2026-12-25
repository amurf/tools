export interface LosslessStripResult {
  readonly bytes: Uint8Array;
  readonly format: 'jpeg' | 'png' | 'webp' | 'unknown';
  readonly strippedBytes: number;
  readonly strippedSegments: readonly string[];
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const PNG_METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

function concatSlices(slices: readonly Uint8Array[], totalLength: number): Uint8Array {
  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of slices) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return out;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

function isPng(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function isWebp(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 12 && readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WEBP'
  );
}

function stripPngLossless(bytes: Uint8Array): LosslessStripResult {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  const strippedSegments: string[] = [];
  let totalLength = 8;
  let offset = 8;

  while (offset + 12 <= bytes.byteLength) {
    const dataLength = view.getUint32(offset, false);
    const chunkEnd = offset + 12 + dataLength;
    if (chunkEnd > bytes.byteLength) {
      return { bytes, format: 'png', strippedBytes: 0, strippedSegments: [] };
    }

    const type = readAscii(bytes, offset + 4, 4);
    if (PNG_METADATA_CHUNKS.has(type)) {
      strippedSegments.push(type);
    } else {
      const slice = bytes.subarray(offset, chunkEnd);
      kept.push(slice);
      totalLength += slice.byteLength;
    }

    offset = chunkEnd;
    if (type === 'IEND') {
      break;
    }
  }

  if (strippedSegments.length === 0) {
    return { bytes, format: 'png', strippedBytes: 0, strippedSegments };
  }

  const out = concatSlices(kept, totalLength);
  return {
    bytes: out,
    format: 'png',
    strippedBytes: Math.max(0, bytes.byteLength - out.byteLength),
    strippedSegments,
  };
}

function stripJpegLossless(bytes: Uint8Array): LosslessStripResult {
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  const strippedSegments: string[] = [];
  let totalLength = 2;
  let offset = 2;

  while (offset + 1 < bytes.byteLength) {
    if (bytes[offset] !== 0xff) {
      const tail = bytes.subarray(offset);
      kept.push(tail);
      totalLength += tail.byteLength;
      break;
    }

    const segStart = offset;
    let markerPos = offset + 1;
    while (markerPos < bytes.byteLength && bytes[markerPos] === 0xff) {
      markerPos += 1;
    }
    if (markerPos >= bytes.byteLength) {
      return { bytes, format: 'jpeg', strippedBytes: 0, strippedSegments: [] };
    }

    const marker = bytes[markerPos] ?? 0;

    // SOS (0xDA) or EOI (0xD9): preserve remainder bit-for-bit
    if (marker === 0xda || marker === 0xd9) {
      const rest = bytes.subarray(segStart);
      kept.push(rest);
      totalLength += rest.byteLength;
      break;
    }

    // Standalone markers without length (RST0..RST7, SOI, TEM)
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      const segEnd = markerPos + 1;
      const slice = bytes.subarray(segStart, segEnd);
      kept.push(slice);
      totalLength += slice.byteLength;
      offset = segEnd;
      continue;
    }

    if (markerPos + 2 >= bytes.byteLength) {
      return { bytes, format: 'jpeg', strippedBytes: 0, strippedSegments: [] };
    }

    const segLen = ((bytes[markerPos + 1] ?? 0) << 8) | (bytes[markerPos + 2] ?? 0);
    const segEnd = markerPos + 1 + segLen;
    if (segLen < 2 || segEnd > bytes.byteLength) {
      return { bytes, format: 'jpeg', strippedBytes: 0, strippedSegments: [] };
    }

    // Strip APP1 (EXIF/GPS/XMP), APP3..APP13 (IPTC/Photoshop/etc.), APP15, and COM (0xFE).
    // Preserve APP0 (JFIF), APP2 (ICC_PROFILE), and APP14 (Adobe color transform).
    const isCom = marker === 0xfe;
    const isMetadataApp = marker === 0xe1 || (marker >= 0xe3 && marker <= 0xed) || marker === 0xef;

    if (isCom || isMetadataApp) {
      strippedSegments.push(isCom ? 'COM' : `APP${marker - 0xe0}`);
    } else {
      const slice = bytes.subarray(segStart, segEnd);
      kept.push(slice);
      totalLength += slice.byteLength;
    }

    offset = segEnd;
  }

  if (strippedSegments.length === 0) {
    return { bytes, format: 'jpeg', strippedBytes: 0, strippedSegments };
  }

  const out = concatSlices(kept, totalLength);
  return {
    bytes: out,
    format: 'jpeg',
    strippedBytes: Math.max(0, bytes.byteLength - out.byteLength),
    strippedSegments,
  };
}

function stripWebpLossless(bytes: Uint8Array): LosslessStripResult {
  const chunks: Uint8Array[] = [];
  const strippedSegments: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let bodyLength = 0;
  let offset = 12;
  let clearedFlags = false;

  while (offset + 8 <= bytes.byteLength) {
    const fourcc = readAscii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const paddedSize = size + (size % 2);
    const chunkTotal = 8 + paddedSize;
    if (offset + chunkTotal > bytes.byteLength) {
      return { bytes, format: 'webp', strippedBytes: 0, strippedSegments: [] };
    }

    if (fourcc === 'EXIF' || fourcc === 'XMP ') {
      strippedSegments.push(fourcc.trim());
    } else if (fourcc === 'VP8X' && size >= 1) {
      const origFlags = bytes[offset + 8] ?? 0;
      const nextFlags = origFlags & ~0x0c; // Clear EXIF (0x08) and XMP (0x04) flags
      if (nextFlags !== origFlags) {
        const copy = bytes.slice(offset, offset + chunkTotal);
        copy[8] = nextFlags;
        chunks.push(copy);
        bodyLength += copy.byteLength;
        clearedFlags = true;
      } else {
        const slice = bytes.subarray(offset, offset + chunkTotal);
        chunks.push(slice);
        bodyLength += slice.byteLength;
      }
    } else {
      const slice = bytes.subarray(offset, offset + chunkTotal);
      chunks.push(slice);
      bodyLength += slice.byteLength;
    }

    offset += chunkTotal;
  }

  if (strippedSegments.length === 0 && !clearedFlags) {
    return { bytes, format: 'webp', strippedBytes: 0, strippedSegments };
  }

  const out = new Uint8Array(12 + bodyLength);
  out.set(bytes.subarray(0, 12), 0);
  new DataView(out.buffer).setUint32(4, 4 + bodyLength, true);
  let cursor = 12;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  return {
    bytes: out,
    format: 'webp',
    strippedBytes: Math.max(0, bytes.byteLength - out.byteLength),
    strippedSegments,
  };
}

/**
 * Losslessly strips EXIF, GPS, XMP, IPTC, comments, and PNG/WebP metadata chunks
 * directly from image bytes without re-encoding pixels. Preserves JPEG `APP0` (JFIF),
 * `APP2` (`ICC_PROFILE`), and `APP14` (Adobe color transform).
 */
export function stripImageMetadataLossless(bytes: Uint8Array): LosslessStripResult {
  if (isJpeg(bytes)) return stripJpegLossless(bytes);
  if (isPng(bytes)) return stripPngLossless(bytes);
  if (isWebp(bytes)) return stripWebpLossless(bytes);
  return {
    bytes,
    format: 'unknown',
    strippedBytes: 0,
    strippedSegments: [],
  };
}

/**
 * Strips ancillary metadata chunks (`eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME`) from PNG bytes
 * without re-encoding image pixels. Guards against WebKit/Safari ImageIO injecting an `eXIf`
 * chunk into `canvas.toBlob('image/png')`.
 */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  return isPng(bytes) ? stripPngLossless(bytes).bytes : bytes;
}

/**
 * Losslessly removes JPEG `APP1` (EXIF/GPS/XMP), `APP3`–`APP13`, `APP15`, and `COM` segments
 * while preserving `APP0` (JFIF), `APP2` (`ICC_PROFILE`), `APP14` (Adobe), quantization/Huffman
 * tables, and SOS entropy-coded image data.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  return isJpeg(bytes) ? stripJpegLossless(bytes).bytes : bytes;
}

/**
 * Losslessly removes WebP `EXIF` and `XMP ` chunks and clears `VP8X` metadata flags.
 */
export function stripWebpMetadata(bytes: Uint8Array): Uint8Array {
  return isWebp(bytes) ? stripWebpLossless(bytes).bytes : bytes;
}
