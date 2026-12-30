const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const PNG_METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

export interface PngMetadataStripResult {
  readonly bytes: Uint8Array;
  readonly strippedBytes: number;
  readonly strippedSegments: readonly string[];
}

export function isPngBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 16 && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

export function stripPngMetadataDetailed(bytes: Uint8Array): PngMetadataStripResult {
  if (!isPngBytes(bytes)) return { bytes, strippedBytes: 0, strippedSegments: [] };

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  const strippedSegments: string[] = [];
  let totalLength = 8;
  let offset = 8;

  while (offset + 12 <= bytes.byteLength) {
    const chunkEnd = offset + 12 + view.getUint32(offset, false);
    if (chunkEnd > bytes.byteLength) return { bytes, strippedBytes: 0, strippedSegments: [] };

    const type = String.fromCharCode(
      bytes[offset + 4] ?? 0,
      bytes[offset + 5] ?? 0,
      bytes[offset + 6] ?? 0,
      bytes[offset + 7] ?? 0,
    );
    if (PNG_METADATA_CHUNKS.has(type)) {
      strippedSegments.push(type);
    } else {
      const slice = bytes.subarray(offset, chunkEnd);
      kept.push(slice);
      totalLength += slice.byteLength;
    }
    offset = chunkEnd;
    if (type === 'IEND') break;
  }

  if (strippedSegments.length === 0) return { bytes, strippedBytes: 0, strippedSegments };

  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of kept) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return {
    bytes: out,
    strippedBytes: Math.max(0, bytes.byteLength - out.byteLength),
    strippedSegments,
  };
}

export const stripPngMetadata = (bytes: Uint8Array): Uint8Array =>
  stripPngMetadataDetailed(bytes).bytes;
