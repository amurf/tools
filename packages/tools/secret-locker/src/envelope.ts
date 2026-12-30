import { sanitizeDownloadFilename, toExactArrayBuffer } from '@tools/core';

export const LOCK_FRAGMENT_MAX_BYTES = 4096;
export const MAX_TEXT_SECRET_BYTES = 16 * 1024 * 1024; // 16 MiB Hard Ceiling for text links / armored blocks

export const ENVELOPE_MAGIC = new Uint8Array([0x53, 0x4c, 0x4b, 0x31]); // "SLK1"
export const ENVELOPE_VERSION = 1;
export const ENVELOPE_HEADER_BYTES = 47;

export const ENVELOPE_KIND_TEXT = 1;
export const ENVELOPE_KIND_FILE = 2;

export const COMPRESSION_NONE = 0;
export const COMPRESSION_DEFLATE_RAW = 1;

export const ARMOR_BEGIN = '-----BEGIN SECRET LOCKER v1-----';
export const ARMOR_END = '-----END SECRET LOCKER v1-----';

export const MIN_ARGON2_MEMORY_KIB = 1024;
export const MAX_ARGON2_MEMORY_KIB = 131_072; // 128 MiB ceiling protects mobile browsers from OOM DoS
export const MAX_ARGON2_ITERATIONS = 16;
export const MAX_ARGON2_PARALLELISM = 4;
export const MAX_ARGON2_WORK_KIB_PASSES = 1_048_576; // memoryKiB * iterations <= 1 GiB-pass

export interface Argon2Params {
  readonly memoryKiB: number;
  readonly iterations: number;
  readonly parallelism: number;
}

export const DEFAULT_ARGON2_PARAMS: Argon2Params = {
  memoryKiB: 32_768, // 32 MiB — strong KDF while safe under iOS Safari Jetsam RAM limits
  iterations: 3,
  parallelism: 1,
};

export type SecretLockerErrorCode =
  | 'EMPTY_INPUT'
  | 'EMPTY_PASSPHRASE'
  | 'INVALID_ENVELOPE'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_VERSION'
  | 'WRONG_KIND'
  | 'WRONG_PASSPHRASE'
  | 'KDF_UNAVAILABLE'
  | 'CANCELLED';

export class SecretLockerError extends Error {
  readonly code: SecretLockerErrorCode;

  constructor(code: SecretLockerErrorCode, message: string) {
    super(message);
    this.name = 'SecretLockerError';
    this.code = code;
  }
}

export type KeyDeriver = (
  passphrase: string,
  salt: Uint8Array,
  params: Argon2Params,
) => Promise<Uint8Array>;

export interface ParsedEnvelopeHeader {
  readonly version: number;
  readonly kind: number;
  readonly compression: number;
  readonly argon2: Argon2Params;
  readonly salt: Uint8Array;
  readonly iv: Uint8Array;
}

export interface EncryptedTextResult {
  readonly bytes: Uint8Array;
  readonly base64url: string;
  readonly mode: 'fragment' | 'armored';
  readonly armoredBlock: string;
  readonly plaintextBytes: number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function isBase64UrlChars(input: string, minLength = 1): boolean {
  if (input.length < minLength) return false;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    const valid =
      (code >= 0x41 && code <= 0x5a) || // A-Z
      (code >= 0x61 && code <= 0x7a) || // a-z
      (code >= 0x30 && code <= 0x39) || // 0-9
      code === 0x2d || // -
      code === 0x5f; // _
    if (!valid) return false;
  }
  return true;
}

export function base64UrlToBytes(input: string): Uint8Array {
  const cleaned = input.replace(/\s+/g, '');
  if (!isBase64UrlChars(cleaned)) {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Invalid base64url secret payload.');
  }
  const padLen = (4 - (cleaned.length % 4)) % 4;
  const base64 = cleaned.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Corrupted base64url secret payload.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function formatArmoredBlock(base64urlPayload: string): string {
  const lines: string[] = [ARMOR_BEGIN];
  for (let i = 0; i < base64urlPayload.length; i += 64) {
    lines.push(base64urlPayload.slice(i, i + 64));
  }
  lines.push(ARMOR_END);
  return lines.join('\n');
}

/**
 * Extracts raw base64url payload from a full /lock#<payload> URL, bare #<payload>,
 * an armored block, or raw base64url text.
 */
export function extractEncodedPayload(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (trimmed.includes(ARMOR_BEGIN) && trimmed.includes(ARMOR_END)) {
    const start = trimmed.indexOf(ARMOR_BEGIN) + ARMOR_BEGIN.length;
    const end = trimmed.indexOf(ARMOR_END);
    if (end <= start) return null;
    const body = trimmed.slice(start, end).replace(/\s+/g, '');
    return isBase64UrlChars(body) ? body : null;
  }

  const hashIndex = trimmed.indexOf('#');
  if (hashIndex !== -1) {
    const fragment = trimmed.slice(hashIndex + 1).trim();
    return isBase64UrlChars(fragment, 20) ? fragment : null;
  }

  const compact = trimmed.replace(/\s+/g, '');
  if (isBase64UrlChars(compact, 20)) {
    return compact;
  }
  return null;
}

async function collectStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes?: number,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (maxBytes !== undefined && total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new SecretLockerError(
          'PAYLOAD_TOO_LARGE',
          'Decompressed text secret exceeds the 16 MB safety limit.',
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function compressPayload(
  raw: Uint8Array,
): Promise<{ readonly bytes: Uint8Array; readonly compression: number }> {
  if (typeof CompressionStream === 'undefined') {
    return { bytes: raw, compression: COMPRESSION_NONE };
  }
  const stream = new Blob([toExactArrayBuffer(raw)])
    .stream()
    .pipeThrough(new CompressionStream('deflate-raw'));
  const compressed = await collectStream(stream);
  return { bytes: compressed, compression: COMPRESSION_DEFLATE_RAW };
}

async function decompressPayload(
  bytes: Uint8Array,
  compression: number,
  maxBytes?: number,
): Promise<Uint8Array> {
  if (compression === COMPRESSION_NONE) {
    if (maxBytes !== undefined && bytes.byteLength > maxBytes) {
      throw new SecretLockerError(
        'PAYLOAD_TOO_LARGE',
        'Decompressed text secret exceeds the 16 MB safety limit.',
      );
    }
    return bytes;
  }
  if (compression !== COMPRESSION_DEFLATE_RAW) {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Unknown compression algorithm in envelope.');
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new SecretLockerError(
      'INVALID_ENVELOPE',
      'Browser does not support deflate-raw decompression.',
    );
  }
  try {
    const stream = new Blob([toExactArrayBuffer(bytes)])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    return await collectStream(stream, maxBytes);
  } catch (error: unknown) {
    if (error instanceof SecretLockerError) {
      throw error;
    }
    throw new SecretLockerError(
      'INVALID_ENVELOPE',
      'Decompression failed; payload may be damaged.',
    );
  }
}

export function encodeEnvelopeHeader(
  kind: number,
  compression: number,
  argon2: Argon2Params,
  salt: Uint8Array,
  iv: Uint8Array,
): Uint8Array {
  if (salt.byteLength !== 16 || iv.byteLength !== 12) {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Salt must be 16 bytes and IV 12 bytes.');
  }
  const header = new Uint8Array(ENVELOPE_HEADER_BYTES);
  const view = new DataView(header.buffer);
  header.set(ENVELOPE_MAGIC, 0);
  header[4] = ENVELOPE_VERSION;
  header[5] = kind;
  header[6] = compression;
  view.setUint32(7, argon2.memoryKiB, false);
  view.setUint32(11, argon2.iterations, false);
  view.setUint32(15, argon2.parallelism, false);
  header.set(salt, 19);
  header.set(iv, 35);
  return header;
}

export function parseEnvelopeHeader(envelope: Uint8Array): ParsedEnvelopeHeader {
  if (envelope.byteLength <= ENVELOPE_HEADER_BYTES + 16) {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Secret payload is too short or incomplete.');
  }
  for (let i = 0; i < ENVELOPE_MAGIC.length; i++) {
    if (envelope[i] !== ENVELOPE_MAGIC[i]) {
      throw new SecretLockerError('INVALID_ENVELOPE', 'Unrecognized secret envelope header.');
    }
  }
  const version = envelope[4] ?? 0;
  if (version !== ENVELOPE_VERSION) {
    throw new SecretLockerError(
      'UNSUPPORTED_VERSION',
      `Unsupported secret envelope version: ${version}.`,
    );
  }
  const kind = envelope[5] ?? 0;
  if (kind !== ENVELOPE_KIND_TEXT && kind !== ENVELOPE_KIND_FILE) {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Unknown envelope payload type.');
  }
  const compression = envelope[6] ?? 0;
  const view = new DataView(envelope.buffer, envelope.byteOffset, ENVELOPE_HEADER_BYTES);
  const memoryKiB = view.getUint32(7, false);
  const iterations = view.getUint32(11, false);
  const parallelism = view.getUint32(15, false);

  if (
    memoryKiB < MIN_ARGON2_MEMORY_KIB ||
    memoryKiB > MAX_ARGON2_MEMORY_KIB ||
    iterations < 1 ||
    iterations > MAX_ARGON2_ITERATIONS ||
    parallelism < 1 ||
    parallelism > MAX_ARGON2_PARALLELISM ||
    memoryKiB * iterations > MAX_ARGON2_WORK_KIB_PASSES
  ) {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Argon2id parameters out of safe bounds.');
  }

  return {
    version,
    kind,
    compression,
    argon2: { memoryKiB, iterations, parallelism },
    salt: envelope.slice(19, 35),
    iv: envelope.slice(35, 47),
  };
}

async function importAesGcmKey(
  rawKey: Uint8Array,
  usage: 'encrypt' | 'decrypt',
): Promise<CryptoKey> {
  const exactBuf = toExactArrayBuffer(rawKey);
  try {
    return await crypto.subtle.importKey('raw', exactBuf, { name: 'AES-GCM' }, false, [usage]);
  } finally {
    rawKey.fill(0);
    new Uint8Array(exactBuf).fill(0);
  }
}

export async function sealBinaryEnvelope(
  kind: number,
  innerPayload: Uint8Array,
  passphrase: string,
  deriveKey: KeyDeriver,
  argon2: Argon2Params = DEFAULT_ARGON2_PARAMS,
): Promise<Uint8Array> {
  if (!passphrase) {
    throw new SecretLockerError('EMPTY_PASSPHRASE', 'Enter a passphrase to lock this secret.');
  }

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const { bytes: compressed, compression } = await compressPayload(innerPayload);
  const header = encodeEnvelopeHeader(kind, compression, argon2, salt, iv);

  const rawKey = await deriveKey(passphrase, salt, argon2);
  const cryptoKey = await importAesGcmKey(rawKey, 'encrypt');

  const ciphertextBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toExactArrayBuffer(iv),
      additionalData: toExactArrayBuffer(header),
    },
    cryptoKey,
    toExactArrayBuffer(compressed),
  );
  const ciphertext = new Uint8Array(ciphertextBuf);

  const envelope = new Uint8Array(header.byteLength + ciphertext.byteLength);
  envelope.set(header, 0);
  envelope.set(ciphertext, header.byteLength);
  return envelope;
}

export async function openBinaryEnvelope(
  envelope: Uint8Array,
  passphrase: string,
  deriveKey: KeyDeriver,
): Promise<{ readonly header: ParsedEnvelopeHeader; readonly payload: Uint8Array }> {
  if (!passphrase) {
    throw new SecretLockerError('EMPTY_PASSPHRASE', 'Enter the passphrase to unlock.');
  }

  const header = parseEnvelopeHeader(envelope);
  if (header.kind === ENVELOPE_KIND_TEXT && envelope.byteLength > MAX_TEXT_SECRET_BYTES + 1024) {
    throw new SecretLockerError(
      'PAYLOAD_TOO_LARGE',
      'Encrypted text secret exceeds the 16 MB link/text limit.',
    );
  }
  const headerBytes = envelope.subarray(0, ENVELOPE_HEADER_BYTES);
  const ciphertext = envelope.subarray(ENVELOPE_HEADER_BYTES);

  const rawKey = await deriveKey(passphrase, header.salt, header.argon2);
  const cryptoKey = await importAesGcmKey(rawKey, 'decrypt');

  let decryptedBuf: ArrayBuffer;
  try {
    decryptedBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toExactArrayBuffer(header.iv),
        additionalData: toExactArrayBuffer(headerBytes),
      },
      cryptoKey,
      toExactArrayBuffer(ciphertext),
    );
  } catch {
    throw new SecretLockerError('WRONG_PASSPHRASE', 'Wrong passphrase or tampered secret payload.');
  }

  const maxDecompressedBytes =
    header.kind === ENVELOPE_KIND_TEXT ? MAX_TEXT_SECRET_BYTES : undefined;
  const payload = await decompressPayload(
    new Uint8Array(decryptedBuf),
    header.compression,
    maxDecompressedBytes,
  );
  return { header, payload };
}

export async function encryptTextSecret(
  plaintext: string,
  passphrase: string,
  deriveKey: KeyDeriver,
  argon2: Argon2Params = DEFAULT_ARGON2_PARAMS,
): Promise<EncryptedTextResult> {
  if (!plaintext) {
    throw new SecretLockerError('EMPTY_INPUT', 'Enter secret text to encrypt.');
  }
  const plainBytes = textEncoder.encode(plaintext);
  const bytes = await sealBinaryEnvelope(
    ENVELOPE_KIND_TEXT,
    plainBytes,
    passphrase,
    deriveKey,
    argon2,
  );
  const base64url = bytesToBase64Url(bytes);
  const armoredBlock = formatArmoredBlock(base64url);
  const mode = plainBytes.byteLength > LOCK_FRAGMENT_MAX_BYTES ? 'armored' : 'fragment';

  return {
    bytes,
    base64url,
    mode,
    armoredBlock,
    plaintextBytes: plainBytes.byteLength,
  };
}

export interface EncryptedFileResult {
  readonly bytes: Uint8Array;
  readonly outputFilename: string;
}

export interface DecryptedFileResult {
  readonly filename: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
}

function packFilePayload(filename: string, mime: string, content: Uint8Array): Uint8Array {
  const safeName = filename.trim() || 'unlocked-file';
  const nameBytes = textEncoder.encode(safeName);
  const mimeBytes = textEncoder.encode(mime.trim() || 'application/octet-stream');
  if (nameBytes.byteLength > 0xffff || mimeBytes.byteLength > 0xffff) {
    throw new SecretLockerError('INVALID_ENVELOPE', 'File metadata header is too large.');
  }

  const packed = new Uint8Array(
    4 + nameBytes.byteLength + mimeBytes.byteLength + content.byteLength,
  );
  const view = new DataView(packed.buffer);
  view.setUint16(0, nameBytes.byteLength, false);
  packed.set(nameBytes, 2);
  const mimeOffset = 2 + nameBytes.byteLength;
  view.setUint16(mimeOffset, mimeBytes.byteLength, false);
  packed.set(mimeBytes, mimeOffset + 2);
  packed.set(content, mimeOffset + 2 + mimeBytes.byteLength);
  return packed;
}

/**
 * Sanitizes an untrusted filename decrypted from a `.enc` envelope via `@tools/core`'s
 * canonical download filename sanitizer.
 */
export function sanitizeDecryptedFilename(raw: string): string {
  return sanitizeDownloadFilename(raw, 'unlocked-file');
}

function unpackFilePayload(packed: Uint8Array): DecryptedFileResult {
  if (packed.byteLength < 4) {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Encrypted file metadata is truncated.');
  }
  const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
  const nameLen = view.getUint16(0, false);
  const mimeLenOffset = 2 + nameLen;
  if (mimeLenOffset + 2 > packed.byteLength) {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Encrypted filename header is corrupted.');
  }
  const mimeLen = view.getUint16(mimeLenOffset, false);
  const dataOffset = mimeLenOffset + 2 + mimeLen;
  if (dataOffset > packed.byteLength) {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Encrypted MIME header is corrupted.');
  }

  try {
    const rawFilename = textDecoder.decode(packed.subarray(2, 2 + nameLen));
    const filename = sanitizeDecryptedFilename(rawFilename);
    const mime =
      textDecoder.decode(packed.subarray(mimeLenOffset + 2, dataOffset)) ||
      'application/octet-stream';
    const bytes = packed.slice(dataOffset);
    return { filename, mime, bytes };
  } catch {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Encrypted file metadata is not valid UTF-8.');
  }
}

export async function encryptFileSecret(
  file: { readonly name: string; readonly mime: string; readonly bytes: Uint8Array },
  passphrase: string,
  deriveKey: KeyDeriver,
  argon2: Argon2Params = DEFAULT_ARGON2_PARAMS,
): Promise<EncryptedFileResult> {
  const inner = packFilePayload(file.name, file.mime, file.bytes);
  const bytes = await sealBinaryEnvelope(ENVELOPE_KIND_FILE, inner, passphrase, deriveKey, argon2);
  const safeBase = sanitizeDownloadFilename(file.name, 'secret');
  const outputFilename = safeBase.toLowerCase().endsWith('.enc')
    ? safeBase
    : sanitizeDownloadFilename(`${safeBase}.enc`, 'secret.enc');
  return { bytes, outputFilename };
}

export async function decryptFileSecret(
  envelopeBytes: Uint8Array,
  passphrase: string,
  deriveKey: KeyDeriver,
): Promise<DecryptedFileResult> {
  const { header, payload } = await openBinaryEnvelope(envelopeBytes, passphrase, deriveKey);
  if (header.kind !== ENVELOPE_KIND_FILE) {
    throw new SecretLockerError(
      'WRONG_KIND',
      'This payload is a text secret, not an encrypted .enc file.',
    );
  }
  return unpackFilePayload(payload);
}

export async function decryptTextSecret(
  encodedOrArmored: string,
  passphrase: string,
  deriveKey: KeyDeriver,
): Promise<string> {
  const payloadStr = extractEncodedPayload(encodedOrArmored);
  if (!payloadStr) {
    throw new SecretLockerError(
      'INVALID_ENVELOPE',
      'Paste a valid secret link, #fragment, or armored secret block.',
    );
  }
  const maxEncodedLen = Math.ceil(((MAX_TEXT_SECRET_BYTES + 1024) * 4) / 3);
  if (payloadStr.length > maxEncodedLen) {
    throw new SecretLockerError(
      'PAYLOAD_TOO_LARGE',
      'Encrypted text secret exceeds the 16 MB link/text limit.',
    );
  }
  const envelopeBytes = base64UrlToBytes(payloadStr);
  if (envelopeBytes.byteLength > MAX_TEXT_SECRET_BYTES + 1024) {
    throw new SecretLockerError(
      'PAYLOAD_TOO_LARGE',
      'Encrypted text secret exceeds the 16 MB link/text limit.',
    );
  }
  const { header, payload } = await openBinaryEnvelope(envelopeBytes, passphrase, deriveKey);
  if (header.kind !== ENVELOPE_KIND_TEXT) {
    throw new SecretLockerError(
      'WRONG_KIND',
      'This payload is an encrypted file (.enc), not a text secret.',
    );
  }
  try {
    return textDecoder.decode(payload);
  } catch {
    throw new SecretLockerError('INVALID_ENVELOPE', 'Decrypted text is not valid UTF-8.');
  }
}
