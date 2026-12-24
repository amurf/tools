const PNG_METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

/**
 * Strips ancillary metadata chunks (`eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME`) from PNG bytes
 * without re-encoding image pixels. Guards against WebKit/Safari ImageIO injecting an `eXIf`
 * chunk into `canvas.toBlob('image/png')`.
 */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  if (
    bytes.byteLength < 16 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47 ||
    bytes[4] !== 0x0d ||
    bytes[5] !== 0x0a ||
    bytes[6] !== 0x1a ||
    bytes[7] !== 0x0a
  ) {
    return bytes;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let totalLength = 8;
  let offset = 8;
  let strippedAny = false;

  while (offset + 12 <= bytes.byteLength) {
    const dataLength = view.getUint32(offset, false);
    const chunkEnd = offset + 12 + dataLength;
    if (chunkEnd > bytes.byteLength) {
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
      const slice = bytes.subarray(offset, chunkEnd);
      kept.push(slice);
      totalLength += slice.byteLength;
    }

    offset = chunkEnd;
    if (type === 'IEND') {
      break;
    }
  }

  if (!strippedAny) {
    return bytes;
  }

  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of kept) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return out;
}

/**
 * Losslessly removes `APP1`–`APP15` (`0xE1`–`0xEF`, covering EXIF/GPS/XMP/ICC/IPTC/Adobe)
 * and `COM` (`0xFE`) comment segments from a JPEG byte stream while preserving SOI, `APP0`
 * (JFIF), quantization/Huffman tables, and SOS entropy-coded image data.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return bytes;
  }

  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let totalLength = 2;
  let offset = 2;
  let strippedAny = false;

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
      return bytes;
    }

    const marker = bytes[markerPos] ?? 0;

    // SOS (0xDA) or EOI (0xD9): preserve remainder verbatim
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
      return bytes;
    }

    const segLen = ((bytes[markerPos + 1] ?? 0) << 8) | (bytes[markerPos + 2] ?? 0);
    const segEnd = markerPos + 1 + segLen;
    if (segLen < 2 || segEnd > bytes.byteLength) {
      return bytes;
    }

    const isMetadataSegment = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (isMetadataSegment) {
      strippedAny = true;
    } else {
      const slice = bytes.subarray(segStart, segEnd);
      kept.push(slice);
      totalLength += slice.byteLength;
    }
    offset = segEnd;
  }

  if (!strippedAny) {
    return bytes;
  }

  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of kept) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return out;
}
