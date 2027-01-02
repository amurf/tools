import { isPngBytes, stripPngMetadataDetailed } from '@tools/core';
import { hasWebpSignature } from './canvas-clamping.ts';

export type LosslessStripResult = {
  readonly bytes: Uint8Array;
  readonly format: 'jpeg' | 'png' | 'webp' | 'unknown';
  readonly strippedBytes: number;
  readonly strippedSegments: readonly string[];
};

const JPEG_MARKER_COM = 0xfe;
const JPEG_MARKER_APP0_JFIF = 0xe0;
const JPEG_MARKER_APP2_ICC = 0xe2;
const JPEG_MARKER_APP14_ADOBE = 0xee;
const JPEG_MARKER_APP15 = 0xef;
const WEBP_VP8X_EXIF_FLAG = 0x08;
const WEBP_VP8X_XMP_FLAG = 0x04;

const isStrippableJpegMetadataMarker = (marker: number): boolean =>
  marker === JPEG_MARKER_COM ||
  (marker >= JPEG_MARKER_APP0_JFIF &&
    marker <= JPEG_MARKER_APP15 &&
    marker !== JPEG_MARKER_APP0_JFIF &&
    marker !== JPEG_MARKER_APP2_ICC &&
    marker !== JPEG_MARKER_APP14_ADOBE);

const isJpeg = (b: Uint8Array): boolean => b.byteLength >= 4 && b[0] === 0xff && b[1] === 0xd8;
const readFourcc = (b: Uint8Array, o: number): string =>
  String.fromCharCode(b[o] ?? 0, b[o + 1] ?? 0, b[o + 2] ?? 0, b[o + 3] ?? 0);
const makeResult = (
  orig: Uint8Array,
  format: LosslessStripResult['format'],
  bytes = orig,
  strippedSegments: readonly string[] = [],
): LosslessStripResult => ({
  bytes,
  format,
  strippedBytes: Math.max(0, orig.byteLength - bytes.byteLength),
  strippedSegments,
});

function concatSlices(slices: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of slices) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  return out;
}

function stripJpegLossless(b: Uint8Array): LosslessStripResult {
  const kept: Uint8Array[] = [b.subarray(0, 2)];
  const stripped: string[] = [];
  let [total, off] = [2, 2];
  const keep = (s: Uint8Array): void => {
    kept.push(s);
    total += s.byteLength;
  };

  while (off + 1 < b.byteLength) {
    if (b[off] !== 0xff) {
      keep(b.subarray(off));
      break;
    }
    const segStart = off;
    let mp = off + 1;
    while (mp < b.byteLength && b[mp] === 0xff) mp += 1;
    if (mp >= b.byteLength) return makeResult(b, 'jpeg');

    const m = b[mp] ?? 0;
    if (m === 0xda || m === 0xd9) {
      keep(b.subarray(segStart));
      break;
    }
    if ((m >= 0xd0 && m <= 0xd8) || m === 0x01) {
      off = mp + 1;
      keep(b.subarray(segStart, off));
      continue;
    }
    if (mp + 2 >= b.byteLength) return makeResult(b, 'jpeg');

    const segLen = ((b[mp + 1] ?? 0) << 8) | (b[mp + 2] ?? 0);
    const segEnd = mp + 1 + segLen;
    if (segLen < 2 || segEnd > b.byteLength) return makeResult(b, 'jpeg');

    if (isStrippableJpegMetadataMarker(m))
      stripped.push(m === JPEG_MARKER_COM ? 'COM' : `APP${m - JPEG_MARKER_APP0_JFIF}`);
    else keep(b.subarray(segStart, segEnd));
    off = segEnd;
  }
  return stripped.length === 0
    ? makeResult(b, 'jpeg')
    : makeResult(b, 'jpeg', concatSlices(kept, total), stripped);
}

function stripWebpLossless(b: Uint8Array): LosslessStripResult {
  const chunks: Uint8Array[] = [];
  const stripped: string[] = [];
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let [bodyLen, off, cleared] = [0, 12, false];

  while (off + 8 <= b.byteLength) {
    const fourcc = readFourcc(b, off);
    const size = view.getUint32(off + 4, true);
    const chunkTotal = 8 + size + (size % 2);
    if (off + chunkTotal > b.byteLength) return makeResult(b, 'webp');

    if (fourcc === 'EXIF' || fourcc === 'XMP ') {
      stripped.push(fourcc.trim());
    } else {
      let chunk = b.subarray(off, off + chunkTotal);
      if (fourcc === 'VP8X' && size >= 1) {
        const orig = b[off + 8] ?? 0;
        const next = orig & ~(WEBP_VP8X_EXIF_FLAG | WEBP_VP8X_XMP_FLAG);
        if (next !== orig) {
          chunk = b.slice(off, off + chunkTotal);
          chunk[8] = next;
          cleared = true;
        }
      }
      chunks.push(chunk);
      bodyLen += chunk.byteLength;
    }
    off += chunkTotal;
  }
  if (stripped.length === 0 && !cleared) return makeResult(b, 'webp');
  const out = concatSlices([b.subarray(0, 12), ...chunks], 12 + bodyLen);
  new DataView(out.buffer).setUint32(4, 4 + bodyLen, true);
  return makeResult(b, 'webp', out, stripped);
}

export function stripImageMetadataLossless(bytes: Uint8Array): LosslessStripResult {
  if (isJpeg(bytes)) return stripJpegLossless(bytes);
  if (isPngBytes(bytes)) return { ...stripPngMetadataDetailed(bytes), format: 'png' };
  if (hasWebpSignature(bytes)) return stripWebpLossless(bytes);
  return makeResult(bytes, 'unknown');
}
