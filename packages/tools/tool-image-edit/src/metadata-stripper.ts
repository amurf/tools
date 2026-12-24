export interface LosslessStripResult {
  readonly bytes: Uint8Array;
  readonly format: 'jpeg' | 'png' | 'webp' | 'unknown';
  readonly strippedBytes: number;
  readonly strippedSegments: readonly string[];
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const PNG_METADATA_CHUNKS = new Set(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME']);

function concatSlices(slices: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const s of slices) total += s.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const s of slices) {
    out.set(s, offset);
    offset += s.byteLength;
  }
  return out;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

function isPng(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function isWebp(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 12 && readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WEBP'
  );
}

function stripJpegMetadata(bytes: Uint8Array): LosslessStripResult {
  const kept: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI FF D8
  const strippedSegments: string[] = [];
  let offset = 2;

  while (offset + 1 < bytes.byteLength) {
    // Skip any 0xFF fill bytes before marker
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.byteLength) break;

    const marker = bytes[offset] ?? 0;
    const markerStart = offset - 1;
    offset += 1;

    // Start of Scan (FF DA) or End of Image (FF D9): copy remainder bit-for-bit
    if (marker === 0xda || marker === 0xd9) {
      kept.push(bytes.subarray(markerStart));
      break;
    }

    // Standalone markers without length (RST0..RST7, TEM)
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      kept.push(bytes.subarray(markerStart, offset));
      continue;
    }

    if (offset + 2 > bytes.byteLength) {
      kept.push(bytes.subarray(markerStart));
      break;
    }

    const segLength = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    const segEnd = offset + segLength;
    if (segLength < 2 || segEnd > bytes.byteLength) {
      kept.push(bytes.subarray(markerStart));
      break;
    }

    // Strip APP1 (EXIF/GPS/XMP), APP3..APP13 (IPTC/Photoshop/etc.), APP15, and COM (FF FE)
    // Preserve APP0 (JFIF), APP2 (ICC_PROFILE), and APP14 (Adobe color transform)
    const isCom = marker === 0xfe;
    const isMetadataApp = marker === 0xe1 || (marker >= 0xe3 && marker <= 0xed) || marker === 0xef;

    if (isCom || isMetadataApp) {
      const label = isCom ? 'COM' : `APP${marker - 0xe0}`;
      strippedSegments.push(label);
    } else {
      kept.push(bytes.subarray(markerStart, segEnd));
    }

    offset = segEnd;
  }

  const out = concatSlices(kept);
  return {
    bytes: out,
    format: 'jpeg',
    strippedBytes: Math.max(0, bytes.byteLength - out.byteLength),
    strippedSegments,
  };
}

function stripPngMetadata(bytes: Uint8Array): LosslessStripResult {
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  const strippedSegments: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;

  while (offset + 12 <= bytes.byteLength) {
    const length = view.getUint32(offset, false);
    const type = readAscii(bytes, offset + 4, 4);
    const chunkTotal = 12 + length;
    if (offset + chunkTotal > bytes.byteLength) {
      kept.push(bytes.subarray(offset));
      break;
    }

    if (PNG_METADATA_CHUNKS.has(type)) {
      strippedSegments.push(type);
    } else {
      kept.push(bytes.subarray(offset, offset + chunkTotal));
    }

    offset += chunkTotal;
    if (type === 'IEND') break;
  }

  const out = concatSlices(kept);
  return {
    bytes: out,
    format: 'png',
    strippedBytes: Math.max(0, bytes.byteLength - out.byteLength),
    strippedSegments,
  };
}

function stripWebpMetadata(bytes: Uint8Array): LosslessStripResult {
  const chunks: Uint8Array[] = [];
  const strippedSegments: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;

  while (offset + 8 <= bytes.byteLength) {
    const fourcc = readAscii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const paddedSize = size + (size % 2);
    const chunkTotal = 8 + paddedSize;
    if (offset + chunkTotal > bytes.byteLength) {
      chunks.push(bytes.subarray(offset));
      break;
    }

    if (fourcc === 'EXIF' || fourcc === 'XMP ') {
      strippedSegments.push(fourcc.trim());
    } else if (fourcc === 'VP8X' && size >= 1) {
      // Clear EXIF (bit 3 = 0x08) and XMP (bit 2 = 0x04) flags in VP8X header
      const copy = bytes.slice(offset, offset + chunkTotal);
      copy[8] = (copy[8] ?? 0) & ~0x0c;
      chunks.push(copy);
    } else {
      chunks.push(bytes.subarray(offset, offset + chunkTotal));
    }
    offset += chunkTotal;
  }

  const body = concatSlices(chunks);
  const out = new Uint8Array(12 + body.byteLength);
  out.set(bytes.subarray(0, 12), 0);
  new DataView(out.buffer).setUint32(4, 4 + body.byteLength, true);
  out.set(body, 12);

  return {
    bytes: out,
    format: 'webp',
    strippedBytes: Math.max(0, bytes.byteLength - out.byteLength),
    strippedSegments,
  };
}

/**
 * Losslessly strips EXIF, GPS, XMP, IPTC, comments, and PNG metadata chunks
 * directly from image file bytes without decoding or re-encoding pixels.
 */
export function stripImageMetadataLossless(bytes: Uint8Array): LosslessStripResult {
  if (isJpeg(bytes)) return stripJpegMetadata(bytes);
  if (isPng(bytes)) return stripPngMetadata(bytes);
  if (isWebp(bytes)) return stripWebpMetadata(bytes);
  return {
    bytes,
    format: 'unknown',
    strippedBytes: 0,
    strippedSegments: [],
  };
}
