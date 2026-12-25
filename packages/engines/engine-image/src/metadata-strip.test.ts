import { describe, expect, it } from 'vite-plus/test';
import { stripJpegMetadata, stripPngMetadata } from './metadata-strip.ts';

function makeJpegSegment(marker: number, payload: Uint8Array): Uint8Array {
  const length = payload.byteLength + 2;
  const seg = new Uint8Array(4 + payload.byteLength);
  seg[0] = 0xff;
  seg[1] = marker;
  seg[2] = (length >> 8) & 0xff;
  seg[3] = length & 0xff;
  seg.set(payload, 4);
  return seg;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.byteLength);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.byteLength, false);
  for (let i = 0; i < 4; i += 1) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  // Dummy CRC bytes (structural tests check chunk retention/removal)
  chunk[8 + data.byteLength] = 0xde;
  chunk[9 + data.byteLength] = 0xad;
  chunk[10 + data.byteLength] = 0xbe;
  chunk[11 + data.byteLength] = 0xef;
  return chunk;
}

function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

describe('metadata-strip', () => {
  it('strips JPEG APP1–APP15 and COM segments while keeping SOI, APP0, DQT, and SOS payload intact', () => {
    const enc = new TextEncoder();
    const soi = new Uint8Array([0xff, 0xd8]);
    const app0 = makeJpegSegment(0xe0, enc.encode('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'));
    const app1Exif = makeJpegSegment(0xe1, enc.encode('Exif\0\0GPS_LAT_37.7749'));
    const app2Icc = makeJpegSegment(0xe2, enc.encode('ICC_PROFILE_DATA'));
    const app13Iptc = makeJpegSegment(0xed, enc.encode('Photoshop 3.0\0IPTC_SECRET'));
    const app14Adobe = makeJpegSegment(0xee, enc.encode('Adobe\0secret'));
    const app15 = makeJpegSegment(0xef, enc.encode('APP15_CUSTOM'));
    const comment = makeJpegSegment(0xfe, enc.encode('Created by SecretCamera'));
    const dqt = makeJpegSegment(0xdb, new Uint8Array([0, 1, 2, 3, 4]));
    const sosAndEoi = new Uint8Array([0xff, 0xda, 0x00, 0x08, 0x01, 0x02, 0x03, 0xff, 0xd9]);

    const dirty = concatBytes(
      soi,
      app0,
      app1Exif,
      app2Icc,
      app13Iptc,
      app14Adobe,
      app15,
      comment,
      dqt,
      sosAndEoi,
    );

    const clean = stripJpegMetadata(dirty);
    const expected = concatBytes(soi, app0, dqt, sosAndEoi);

    expect(clean).toEqual(expected);
    const ascii = new TextDecoder('latin1').decode(clean);
    expect(ascii).not.toContain('GPS_LAT_37.7749');
    expect(ascii).not.toContain('ICC_PROFILE_DATA');
    expect(ascii).not.toContain('IPTC_SECRET');
    expect(ascii).not.toContain('APP15_CUSTOM');
    expect(ascii).not.toContain('SecretCamera');
    expect(ascii).toContain('JFIF');

    // Already-clean JPEG returns exact input reference
    expect(stripJpegMetadata(clean)).toBe(clean);
  });

  it('strips PNG eXIf, tEXt, iTXt, zTXt, and tIME chunks while preserving IHDR, IDAT, and IEND bit-for-bit', () => {
    const enc = new TextEncoder();
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = makePngChunk('IHDR', new Uint8Array(13));
    const exif = makePngChunk('eXIf', enc.encode('MM\0*GPS_COORDS'));
    const text = makePngChunk('tEXt', enc.encode('Author\0Private User'));
    const itxt = makePngChunk('iTXt', enc.encode('XML:com.adobe.xmp\0secret'));
    const ztxt = makePngChunk('zTXt', enc.encode('Comment\0\0compressed'));
    const time = makePngChunk('tIME', new Uint8Array([0x07, 0xea, 0x01, 0x02, 0x03, 0x04, 0x05]));
    const idat = makePngChunk('IDAT', new Uint8Array([0x78, 0x9c, 0x63, 0x00, 0x01]));
    const iend = makePngChunk('IEND', new Uint8Array(0));

    const dirty = concatBytes(sig, ihdr, exif, text, itxt, ztxt, time, idat, iend);
    const clean = stripPngMetadata(dirty);
    const expected = concatBytes(sig, ihdr, idat, iend);

    expect(clean).toEqual(expected);
    const ascii = new TextDecoder('latin1').decode(clean);
    expect(ascii).not.toContain('eXIf');
    expect(ascii).not.toContain('tEXt');
    expect(ascii).not.toContain('iTXt');
    expect(ascii).not.toContain('zTXt');
    expect(ascii).not.toContain('tIME');
    expect(ascii).not.toContain('GPS_COORDS');
    expect(ascii).not.toContain('Private User');

    // Already-clean PNG returns exact input reference
    expect(stripPngMetadata(clean)).toBe(clean);
  });

  it('returns non-matching or truncated buffers untouched without throwing', () => {
    const notImage = new TextEncoder().encode('hello world');
    expect(stripJpegMetadata(notImage)).toBe(notImage);
    expect(stripPngMetadata(notImage)).toBe(notImage);

    const truncatedJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x50, 0x01]);
    expect(stripJpegMetadata(truncatedJpeg)).toBe(truncatedJpeg);

    const truncatedPng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0xff, 0x65, 0x58, 0x49,
      0x66,
    ]);
    expect(stripPngMetadata(truncatedPng)).toBe(truncatedPng);
  });
});
