import type { Buffer } from 'node:buffer';

export function selectContentEncoding(
  acceptEncodingHeader: string | string[] | undefined,
  ext: string,
  byteLength: number,
): 'br' | 'gzip' | null;
export function compressPayload(body: Buffer, encoding: 'br' | 'gzip' | null): Buffer;
