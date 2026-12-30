import { toExactArrayBuffer } from '@tools/core';

export const LOCK_FRAGMENT_MAX_BYTES = 4096;
const MAX_DECRYPTED_FILENAME_LEN = 180;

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
export const MAX_ARGON2_WORK_KIB_PASSES = 1_048_576;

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
export interface EncryptedFileResult {
  readonly bytes: Uint8Array;
  readonly outputFilename: string;
}
export interface DecryptedFileResult {
  readonly filename: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function fail(code: SecretLockerErrorCode, message: string): never {
  throw new SecretLockerError(code, message);
}

const isBase64UrlChars = (input: string, min = 1): boolean =>
  input.length >= min && /^[A-Za-z0-9_-]+$/.test(input);

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array {
  const cleaned = input.replace(/\s+/g, '');
  if (!isBase64UrlChars(cleaned)) fail('INVALID_ENVELOPE', 'Invalid base64url secret payload.');
  const b64 =
    cleaned.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (cleaned.length % 4)) % 4);
  try {
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    return fail('INVALID_ENVELOPE', 'Corrupted base64url secret payload.');
  }
}

export function formatArmoredBlock(payload: string): string {
  const lines = [ARMOR_BEGIN];
  for (let i = 0; i < payload.length; i += 64) lines.push(payload.slice(i, i + 64));
  lines.push(ARMOR_END);
  return lines.join('\n');
}

/** Extracts raw base64url payload from a /lock# URL, bare #fragment, armored block, or raw text. */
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

  const hashIdx = trimmed.indexOf('#');
  if (hashIdx !== -1) {
    const fragment = trimmed.slice(hashIdx + 1).trim();
    return isBase64UrlChars(fragment, 20) ? fragment : null;
  }

  const compact = trimmed.replace(/\s+/g, '');
  return isBase64UrlChars(compact, 20) ? compact : null;
}

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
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
  return { bytes: await collectStream(stream), compression: COMPRESSION_DEFLATE_RAW };
}

async function decompressPayload(bytes: Uint8Array, compression: number): Promise<Uint8Array> {
  if (compression === COMPRESSION_NONE) return bytes;
  if (compression !== COMPRESSION_DEFLATE_RAW) {
    fail('INVALID_ENVELOPE', 'Unknown compression algorithm in envelope.');
  }
  if (typeof DecompressionStream === 'undefined') {
    fail('INVALID_ENVELOPE', 'Browser does not support deflate-raw decompression.');
  }
  try {
    const stream = new Blob([toExactArrayBuffer(bytes)])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    return await collectStream(stream);
  } catch {
    return fail('INVALID_ENVELOPE', 'Decompression failed; payload may be damaged.');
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
    fail('INVALID_ENVELOPE', 'Salt must be 16 bytes and IV 12 bytes.');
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
    fail('INVALID_ENVELOPE', 'Secret payload is too short or incomplete.');
  }
  if (ENVELOPE_MAGIC.some((b, i) => envelope[i] !== b)) {
    fail('INVALID_ENVELOPE', 'Unrecognized secret envelope header.');
  }
  const version = envelope[4] ?? 0;
  if (version !== ENVELOPE_VERSION) {
    fail('UNSUPPORTED_VERSION', `Unsupported secret envelope version: ${version}.`);
  }
  const kind = envelope[5] ?? 0;
  if (kind !== ENVELOPE_KIND_TEXT && kind !== ENVELOPE_KIND_FILE) {
    fail('INVALID_ENVELOPE', 'Unknown envelope payload type.');
  }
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
    fail('INVALID_ENVELOPE', 'Argon2id parameters out of safe bounds.');
  }
  return {
    version,
    kind,
    compression: envelope[6] ?? 0,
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
  if (!passphrase) fail('EMPTY_PASSPHRASE', 'Enter a passphrase to lock this secret.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const { bytes: compressed, compression } = await compressPayload(innerPayload);
  const header = encodeEnvelopeHeader(kind, compression, argon2, salt, iv);
  const key = await importAesGcmKey(await deriveKey(passphrase, salt, argon2), 'encrypt');

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toExactArrayBuffer(iv), additionalData: toExactArrayBuffer(header) },
      key,
      toExactArrayBuffer(compressed),
    ),
  );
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
  if (!passphrase) fail('EMPTY_PASSPHRASE', 'Enter the passphrase to unlock.');
  const header = parseEnvelopeHeader(envelope);
  const key = await importAesGcmKey(
    await deriveKey(passphrase, header.salt, header.argon2),
    'decrypt',
  );

  let decryptedBuf: ArrayBuffer;
  try {
    decryptedBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toExactArrayBuffer(header.iv),
        additionalData: toExactArrayBuffer(envelope.subarray(0, ENVELOPE_HEADER_BYTES)),
      },
      key,
      toExactArrayBuffer(envelope.subarray(ENVELOPE_HEADER_BYTES)),
    );
  } catch {
    return fail('WRONG_PASSPHRASE', 'Wrong passphrase or tampered secret payload.');
  }

  const payload = await decompressPayload(new Uint8Array(decryptedBuf), header.compression);
  return { header, payload };
}

export async function encryptTextSecret(
  plaintext: string,
  passphrase: string,
  deriveKey: KeyDeriver,
  argon2: Argon2Params = DEFAULT_ARGON2_PARAMS,
): Promise<EncryptedTextResult> {
  if (!plaintext) fail('EMPTY_INPUT', 'Enter secret text to encrypt.');
  const plainBytes = textEncoder.encode(plaintext);
  const bytes = await sealBinaryEnvelope(
    ENVELOPE_KIND_TEXT,
    plainBytes,
    passphrase,
    deriveKey,
    argon2,
  );
  const base64url = bytesToBase64Url(bytes);
  return {
    bytes,
    base64url,
    mode: plainBytes.byteLength > LOCK_FRAGMENT_MAX_BYTES ? 'armored' : 'fragment',
    armoredBlock: formatArmoredBlock(base64url),
    plaintextBytes: plainBytes.byteLength,
  };
}

export function sanitizeDecryptedFilename(raw: string): string {
  let clean = '';
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw.charCodeAt(i);
    if (
      c > 0x1f &&
      c !== 0x7f &&
      c !== 0x200e &&
      c !== 0x200f &&
      (c < 0x202a || c > 0x202e) &&
      (c < 0x2066 || c > 0x2069)
    ) {
      clean += raw[i] ?? '';
    }
  }
  const base = (
    clean
      .trim()
      .split(/[\\/]+/)
      .filter(Boolean)
      .at(-1) ?? ''
  )
    .replace(/[<>:"|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  if (!base) return 'unlocked-file';
  if (base.length <= MAX_DECRYPTED_FILENAME_LEN) return base;
  const dot = base.lastIndexOf('.');
  return dot > 0 && base.length - dot <= 16
    ? `${base.slice(0, MAX_DECRYPTED_FILENAME_LEN - (base.length - dot))}${base.slice(dot)}`
    : base.slice(0, MAX_DECRYPTED_FILENAME_LEN);
}

function packFilePayload(filename: string, mime: string, content: Uint8Array): Uint8Array {
  const nameBytes = textEncoder.encode(filename.trim() || 'unlocked-file');
  const mimeBytes = textEncoder.encode(mime.trim() || 'application/octet-stream');
  if (nameBytes.byteLength > 0xffff || mimeBytes.byteLength > 0xffff) {
    fail('INVALID_ENVELOPE', 'File metadata header is too large.');
  }
  const packed = new Uint8Array(
    4 + nameBytes.byteLength + mimeBytes.byteLength + content.byteLength,
  );
  const view = new DataView(packed.buffer);
  const mimeOffset = 2 + nameBytes.byteLength;
  view.setUint16(0, nameBytes.byteLength, false);
  packed.set(nameBytes, 2);
  view.setUint16(mimeOffset, mimeBytes.byteLength, false);
  packed.set(mimeBytes, mimeOffset + 2);
  packed.set(content, mimeOffset + 2 + mimeBytes.byteLength);
  return packed;
}

function unpackFilePayload(packed: Uint8Array): DecryptedFileResult {
  if (packed.byteLength < 4) fail('INVALID_ENVELOPE', 'Encrypted file metadata is truncated.');
  const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
  const mimeLenOffset = 2 + view.getUint16(0, false);
  if (mimeLenOffset + 2 > packed.byteLength) {
    fail('INVALID_ENVELOPE', 'Encrypted filename header is corrupted.');
  }
  const dataOffset = mimeLenOffset + 2 + view.getUint16(mimeLenOffset, false);
  if (dataOffset > packed.byteLength) {
    fail('INVALID_ENVELOPE', 'Encrypted MIME header is corrupted.');
  }
  try {
    return {
      filename: sanitizeDecryptedFilename(textDecoder.decode(packed.subarray(2, mimeLenOffset))),
      mime:
        textDecoder.decode(packed.subarray(mimeLenOffset + 2, dataOffset)) ||
        'application/octet-stream',
      bytes: packed.slice(dataOffset),
    };
  } catch {
    return fail('INVALID_ENVELOPE', 'Encrypted file metadata is not valid UTF-8.');
  }
}

export async function encryptFileSecret(
  file: { readonly name: string; readonly mime: string; readonly bytes: Uint8Array },
  passphrase: string,
  deriveKey: KeyDeriver,
  argon2: Argon2Params = DEFAULT_ARGON2_PARAMS,
): Promise<EncryptedFileResult> {
  const bytes = await sealBinaryEnvelope(
    ENVELOPE_KIND_FILE,
    packFilePayload(file.name, file.mime, file.bytes),
    passphrase,
    deriveKey,
    argon2,
  );
  const safeBase = file.name.trim() || 'secret';
  const outputFilename = safeBase.toLowerCase().endsWith('.enc') ? safeBase : `${safeBase}.enc`;
  return { bytes, outputFilename };
}

export async function decryptFileSecret(
  envelopeBytes: Uint8Array,
  passphrase: string,
  deriveKey: KeyDeriver,
): Promise<DecryptedFileResult> {
  const { header, payload } = await openBinaryEnvelope(envelopeBytes, passphrase, deriveKey);
  if (header.kind !== ENVELOPE_KIND_FILE) {
    fail('WRONG_KIND', 'This payload is a text secret, not an encrypted .enc file.');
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
    fail('INVALID_ENVELOPE', 'Paste a valid secret link, #fragment, or armored secret block.');
  }
  const envelopeBytes = base64UrlToBytes(payloadStr);
  const { header, payload } = await openBinaryEnvelope(envelopeBytes, passphrase, deriveKey);
  if (header.kind !== ENVELOPE_KIND_TEXT) {
    fail('WRONG_KIND', 'This payload is an encrypted file (.enc), not a text secret.');
  }
  try {
    return textDecoder.decode(payload);
  } catch {
    return fail('INVALID_ENVELOPE', 'Decrypted text is not valid UTF-8.');
  }
}
