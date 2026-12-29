import { SUITE_ORIGIN } from '@suite/core';
import { argon2id } from 'hash-wasm';
import { describe, expect, it } from 'vite-plus/test';
import {
  ARMOR_BEGIN,
  ARMOR_END,
  base64UrlToBytes,
  bytesToBase64Url,
  decryptFileSecret,
  decryptTextSecret,
  encodeEnvelopeHeader,
  encryptFileSecret,
  encryptTextSecret,
  ENVELOPE_HEADER_BYTES,
  ENVELOPE_KIND_TEXT,
  extractEncodedPayload,
  MAX_ARGON2_ITERATIONS,
  MAX_ARGON2_MEMORY_KIB,
  parseEnvelopeHeader,
  sanitizeDecryptedFilename,
  type Argon2Params,
  type KeyDeriver,
} from './envelope.ts';
import { generateMemorablePassphrase } from './passphrase.ts';

// Fast deterministic Argon2id parameters for unit tests while exercising the real hash-wasm binary
const TEST_ARGON2: Argon2Params = {
  memoryKiB: 1024,
  iterations: 1,
  parallelism: 1,
};

const realArgon2Deriver: KeyDeriver = async (passphrase, salt, params) =>
  argon2id({
    password: passphrase,
    salt,
    memorySize: params.memoryKiB,
    iterations: params.iterations,
    parallelism: params.parallelism,
    hashLength: 32,
    outputType: 'binary',
  });

describe('Secret Locker version = 1 text envelope', () => {
  it('round-trips plaintext <= 4 KB as unpadded base64url #fragment payload', async () => {
    const secret = 'API token: sk_test_99118822 — stays on device!';
    const passphrase = generateMemorablePassphrase();
    expect(passphrase.split('-')).toHaveLength(5);

    const locked = await encryptTextSecret(secret, passphrase, realArgon2Deriver, TEST_ARGON2);
    expect(locked.mode).toBe('fragment');
    expect(locked.base64url).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(locked.base64url).not.toContain('=');

    const shareUrl = `${SUITE_ORIGIN}/lock#${locked.base64url}`;
    const unlocked = await decryptTextSecret(shareUrl, passphrase, realArgon2Deriver);
    expect(unlocked).toBe(secret);
  });

  it('automatically switches to an armored text block when plaintext exceeds 4 KB', async () => {
    const largeSecret = 'Sensitive paragraph line 0123456789.\n'.repeat(140); // > 4096 bytes
    expect(new TextEncoder().encode(largeSecret).byteLength).toBeGreaterThan(4096);

    const locked = await encryptTextSecret(
      largeSecret,
      'cedar-lantern-orbit-quartz-prism',
      realArgon2Deriver,
      TEST_ARGON2,
    );

    expect(locked.mode).toBe('armored');
    expect(ARMOR_BEGIN).toBe('-----BEGIN SECRET LOCKER v1-----');
    expect(ARMOR_END).toBe('-----END SECRET LOCKER v1-----');
    expect(locked.armoredBlock.startsWith(ARMOR_BEGIN)).toBe(true);
    expect(locked.armoredBlock.endsWith(ARMOR_END)).toBe(true);
    expect(extractEncodedPayload(locked.armoredBlock)).toBe(locked.base64url);

    const unlocked = await decryptTextSecret(
      locked.armoredBlock,
      'cedar-lantern-orbit-quartz-prism',
      realArgon2Deriver,
    );
    expect(unlocked).toBe(largeSecret);
  });

  it('rejects wrong passphrases', async () => {
    const locked = await encryptTextSecret(
      'top secret note',
      'right-passphrase',
      realArgon2Deriver,
      TEST_ARGON2,
    );

    await expect(
      decryptTextSecret(locked.base64url, 'wrong-passphrase', realArgon2Deriver),
    ).rejects.toMatchObject({
      code: 'WRONG_PASSPHRASE',
    });
  });

  it('rejects tampered header bytes (authenticated via AAD) and tampered ciphertext bytes', async () => {
    const locked = await encryptTextSecret(
      'authenticated envelope payload',
      'passphrase-123',
      realArgon2Deriver,
      TEST_ARGON2,
    );

    // Tamper valid non-KDF header byte (byte 6 = compression flag) so header parsing & KDF succeed
    // with the exact same AES key and only AES-GCM AAD verification rejects the envelope
    const tamperedHeader = new Uint8Array(locked.bytes);
    const compressionByte = tamperedHeader[6] ?? 0;
    tamperedHeader[6] = compressionByte ^ 0x01;
    await expect(
      decryptTextSecret(bytesToBase64Url(tamperedHeader), 'passphrase-123', realArgon2Deriver),
    ).rejects.toMatchObject({
      code: 'WRONG_PASSPHRASE',
    });

    // Tamper ciphertext byte
    const tamperedCipher = base64UrlToBytes(locked.base64url);
    const cipherIdx = ENVELOPE_HEADER_BYTES + 2;
    const orig = tamperedCipher[cipherIdx] ?? 0;
    tamperedCipher[cipherIdx] = orig ^ 0xff;
    await expect(
      decryptTextSecret(bytesToBase64Url(tamperedCipher), 'passphrase-123', realArgon2Deriver),
    ).rejects.toMatchObject({
      code: 'WRONG_PASSPHRASE',
    });
  });
});

describe('Secret Locker version = 1 encrypted .enc file envelope', () => {
  it('round-trips arbitrary binary bytes and encrypts the original filename inside AES-256-GCM', async () => {
    const originalBytes = new Uint8Array([0, 1, 2, 3, 255, 128, 64, 42, 99, 100]);
    const originalName = 'confidential-passport-2026.pdf';

    const locked = await encryptFileSecret(
      { name: originalName, mime: 'application/pdf', bytes: originalBytes },
      'file-passphrase-99',
      realArgon2Deriver,
      TEST_ARGON2,
    );

    expect(locked.outputFilename).toBe('confidential-passport-2026.pdf.enc');
    // Original filename must NOT appear in plaintext inside the encrypted .enc envelope
    const rawLatin1 = new TextDecoder('latin1').decode(locked.bytes);
    expect(rawLatin1).not.toContain('confidential-passport');

    const unlocked = await decryptFileSecret(locked.bytes, 'file-passphrase-99', realArgon2Deriver);
    expect(unlocked.filename).toBe(originalName);
    expect(unlocked.mime).toBe('application/pdf');
    expect(Array.from(unlocked.bytes)).toEqual(Array.from(originalBytes));
  });

  it('rejects wrong passphrases and tampered .enc file payloads', async () => {
    const locked = await encryptFileSecret(
      { name: 'notes.txt', mime: 'text/plain', bytes: new TextEncoder().encode('hello world') },
      'right-file-pass',
      realArgon2Deriver,
      TEST_ARGON2,
    );

    await expect(
      decryptFileSecret(locked.bytes, 'wrong-file-pass', realArgon2Deriver),
    ).rejects.toMatchObject({ code: 'WRONG_PASSPHRASE' });

    const tampered = new Uint8Array(locked.bytes);
    const idx = tampered.byteLength - 3;
    tampered[idx] = (tampered[idx] ?? 0) ^ 0x55;
    await expect(
      decryptFileSecret(tampered, 'right-file-pass', realArgon2Deriver),
    ).rejects.toMatchObject({ code: 'WRONG_PASSPHRASE' });
  });

  it('rejects excessive Argon2id parameters that could DoS mobile browsers', () => {
    const salt = new Uint8Array(16).fill(1);
    const iv = new Uint8Array(12).fill(2);
    const makeEnvelope = (argon2: Argon2Params): Uint8Array => {
      const header = encodeEnvelopeHeader(ENVELOPE_KIND_TEXT, 0, argon2, salt, iv);
      const out = new Uint8Array(header.byteLength + 32);
      out.set(header, 0);
      return out;
    };

    expect(() =>
      parseEnvelopeHeader(
        makeEnvelope({ memoryKiB: MAX_ARGON2_MEMORY_KIB + 1, iterations: 1, parallelism: 1 }),
      ),
    ).toThrow(/Argon2id parameters out of safe bounds/);

    expect(() =>
      parseEnvelopeHeader(
        makeEnvelope({ memoryKiB: 16_384, iterations: MAX_ARGON2_ITERATIONS + 1, parallelism: 1 }),
      ),
    ).toThrow(/Argon2id parameters out of safe bounds/);

    expect(() =>
      parseEnvelopeHeader(
        makeEnvelope({
          memoryKiB: MAX_ARGON2_MEMORY_KIB,
          iterations: MAX_ARGON2_ITERATIONS,
          parallelism: 1,
        }),
      ),
    ).toThrow(/Argon2id parameters out of safe bounds/);
  });

  it('sanitizes hostile decrypted filenames against path traversal, control chars, and bidi spoofing', async () => {
    expect(sanitizeDecryptedFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeDecryptedFilename('C:\\Windows\\System32\\evil.exe')).toBe('evil.exe');
    expect(sanitizeDecryptedFilename('invoice\u202egnp.exe')).toBe('invoicegnp.exe');
    expect(sanitizeDecryptedFilename('...hidden\u0000name.txt')).toBe('hiddenname.txt');
    expect(sanitizeDecryptedFilename('   /..   ')).toBe('unlocked-file');

    const locked = await encryptFileSecret(
      {
        name: '../../secret/report\u202efdp.exe',
        mime: 'application/octet-stream',
        bytes: new Uint8Array([1, 2, 3]),
      },
      'safe-pass',
      realArgon2Deriver,
      TEST_ARGON2,
    );
    const unlocked = await decryptFileSecret(locked.bytes, 'safe-pass', realArgon2Deriver);
    expect(unlocked.filename).toBe('reportfdp.exe');
  });
});
