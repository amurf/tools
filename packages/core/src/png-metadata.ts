const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const PNG_METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

export interface PngMetadataStripResult {
  readonly bytes: Uint8Array;
  readonly strippedBytes: number;
  readonly strippedSegments: readonly string[];
}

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

export function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

/**
 * Losslessly removes ancillary PNG metadata chunks (`eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME`)
 * and reports what was removed. Hosted in `@suite/core` per ADR-0006 so both
 * `@suite/engine-image` and `@suite/engine-pdf` guard against Safari/WebKit ImageIO `eXIf`
 * injection without violating ADR-0003's zero cross-Engine rule.
 */
export function stripPngMetadataDetailed(bytes: Uint8Array): PngMetadataStripResult {
  if (!isPngBytes(bytes)) {
    return { bytes, strippedBytes: 0, strippedSegments: [] };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  const strippedSegments: string[] = [];
  let totalLength = 8;
  let offset = 8;

  while (offset + 12 <= bytes.byteLength) {
    const dataLength = view.getUint32(offset, false);
    const chunkEnd = offset + 12 + dataLength;
    if (chunkEnd > bytes.byteLength) {
      return { bytes, strippedBytes: 0, strippedSegments: [] };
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
    return { bytes, strippedBytes: 0, strippedSegments };
  }

  const out = concatSlices(kept, totalLength);
  return {
    bytes: out,
    strippedBytes: Math.max(0, bytes.byteLength - out.byteLength),
    strippedSegments,
  };
}

/**
 * Strips ancillary metadata chunks (`eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME`) from PNG bytes
 * without re-encoding image pixels.
 */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  return stripPngMetadataDetailed(bytes).bytes;
}
