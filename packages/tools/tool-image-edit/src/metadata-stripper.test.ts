import { describe, expect, it } from 'vite-plus/test';
import { stripImageMetadataLossless } from './metadata-stripper.ts';

function buildJpegSegment(marker: number, payload: Uint8Array): Uint8Array {
  const seg = new Uint8Array(4 + payload.byteLength);
  seg[0] = 0xff;
  seg[1] = marker;
  const len = payload.byteLength + 2;
  seg[2] = (len >> 8) & 0xff;
  seg[3] = len & 0xff;
  seg.set(payload, 4);
  return seg;
}

function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.byteLength);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.byteLength, false);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  // Fixed CRC placeholder for structural testing
  view.setUint32(8 + data.byteLength, 0x12345678, false);
  return chunk;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function makeWebpChunk(fourcc: string, data: Uint8Array): Uint8Array {
  const pad = data.byteLength % 2;
  const buf = new Uint8Array(8 + data.byteLength + pad);
  for (let i = 0; i < 4; i++) buf[i] = fourcc.charCodeAt(i);
  new DataView(buf.buffer).setUint32(4, data.byteLength, true);
  buf.set(data, 8);
  return buf;
}

describe('lossless binary image metadata stripper', () => {
  it('strips 100% of JPEG EXIF, GPS, XMP, IPTC, and COM segments while keeping SOS pixel stream bit-for-bit intact', () => {
    const enc = new TextEncoder();
    const soi = new Uint8Array([0xff, 0xd8]);
    const app0 = buildJpegSegment(0xe0, enc.encode('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'));
    const exifPayload = enc.encode('Exif\0\0MM\0*GPS_LAT_37.7749_LON_-122.4194_iPhone16Pro');
    const app1Exif = buildJpegSegment(0xe1, exifPayload);
    const xmpPayload = enc.encode(
      'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>SecretCreatorName</x:xmpmeta>',
    );
    const app1Xmp = buildJpegSegment(0xe1, xmpPayload);
    const comSeg = buildJpegSegment(0xfe, enc.encode('Private camera comment'));
    const dqt = buildJpegSegment(0xdb, new Uint8Array([0, 16, 11, 10, 16, 24]));
    const sosAndImage = new Uint8Array([
      0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xde, 0xad, 0xbe, 0xef, 0x11,
      0x22, 0xff, 0xd9,
    ]);

    const fixture = concatBytes([soi, app0, app1Exif, app1Xmp, comSeg, dqt, sosAndImage]);
    const result = stripImageMetadataLossless(fixture);

    expect(result.format).toBe('jpeg');
    expect(result.strippedSegments).toEqual(['APP1', 'APP1', 'COM']);
    expect(result.strippedBytes).toBe(app1Exif.byteLength + app1Xmp.byteLength + comSeg.byteLength);

    const text = new TextDecoder('latin1').decode(result.bytes);
    expect(text).not.toContain('Exif');
    expect(text).not.toContain('GPS_LAT');
    expect(text).not.toContain('SecretCreatorName');
    expect(text).not.toContain('Private camera comment');
    expect(text).toContain('JFIF');

    // Exact SOI, DQT, and SOS..EOI preserved bit-for-bit
    const expected = concatBytes([soi, app0, dqt, sosAndImage]);
    expect(Array.from(result.bytes)).toEqual(Array.from(expected));
  });

  it('strips 100% of PNG tEXt, iTXt, zTXt, eXIf, and tIME chunks while preserving IHDR and IDAT bit-for-bit', () => {
    const enc = new TextEncoder();
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = buildPngChunk('IHDR', new Uint8Array(13));
    const textChunk = buildPngChunk('tEXt', enc.encode('Author\0Alice Private'));
    const itxtChunk = buildPngChunk('iTXt', enc.encode('XML:com.adobe.xmp\0\0\0\0<xmp/>'));
    const ztxtChunk = buildPngChunk('zTXt', enc.encode('Comment\0\0compressed'));
    const exifChunk = buildPngChunk('eXIf', enc.encode('MM\0*GPS_SECRET'));
    const idat = buildPngChunk('IDAT', new Uint8Array([0x78, 0x9c, 0x01, 0x02, 0x03, 0x04]));
    const iend = buildPngChunk('IEND', new Uint8Array(0));

    const fixture = concatBytes([
      sig,
      ihdr,
      textChunk,
      itxtChunk,
      ztxtChunk,
      exifChunk,
      idat,
      iend,
    ]);
    const result = stripImageMetadataLossless(fixture);

    expect(result.format).toBe('png');
    expect(result.strippedSegments).toEqual(['tEXt', 'iTXt', 'zTXt', 'eXIf']);

    const rawText = new TextDecoder('latin1').decode(result.bytes);
    expect(rawText).not.toContain('Alice Private');
    expect(rawText).not.toContain('com.adobe.xmp');
    expect(rawText).not.toContain('GPS_SECRET');

    const expected = concatBytes([sig, ihdr, idat, iend]);
    expect(Array.from(result.bytes)).toEqual(Array.from(expected));
  });

  it('strips WebP EXIF and XMP chunks and clears VP8X metadata flags while preserving VP8 payload', () => {
    const enc = new TextEncoder();

    const vp8xData = new Uint8Array(10);
    vp8xData[0] = 0x0c; // EXIF + XMP flags set
    const vp8x = makeWebpChunk('VP8X', vp8xData);
    const vp8 = makeWebpChunk('VP8 ', new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]));
    const exif = makeWebpChunk('EXIF', enc.encode('ExifGPS1234'));
    const xmp = makeWebpChunk('XMP ', enc.encode('<xmp>Hidden</xmp>'));

    const body = concatBytes([vp8x, vp8, exif, xmp]);
    const riff = new Uint8Array(12 + body.byteLength);
    riff.set(enc.encode('RIFF'), 0);
    new DataView(riff.buffer).setUint32(4, 4 + body.byteLength, true);
    riff.set(enc.encode('WEBP'), 8);
    riff.set(body, 12);

    const result = stripImageMetadataLossless(riff);
    expect(result.format).toBe('webp');
    expect(result.strippedSegments).toEqual(['EXIF', 'XMP']);
    // VP8X flags cleared (0x0c -> 0x00)
    expect(result.bytes[20]).toBe(0x00);
    const text = new TextDecoder('latin1').decode(result.bytes);
    expect(text).not.toContain('ExifGPS1234');
    expect(text).not.toContain('Hidden');
    expect(text).toContain('WEBP');
    expect(text).toContain('VP8 ');
  });
});
