import { bindEphemeralWorkerHandler } from '@tools/core';
import { argon2id } from 'hash-wasm';

interface Argon2WorkerRequest {
  readonly passphrase: string;
  readonly salt: Uint8Array;
  readonly memoryKiB: number;
  readonly iterations: number;
  readonly parallelism: number;
}

function isRequest(data: unknown): data is Argon2WorkerRequest {
  if (typeof data !== 'object' || data === null) return false;
  return (
    'passphrase' in data &&
    typeof data.passphrase === 'string' &&
    'salt' in data &&
    data.salt instanceof Uint8Array &&
    'memoryKiB' in data &&
    typeof data.memoryKiB === 'number' &&
    'iterations' in data &&
    typeof data.iterations === 'number' &&
    'parallelism' in data &&
    typeof data.parallelism === 'number'
  );
}

bindEphemeralWorkerHandler<Argon2WorkerRequest, Uint8Array>({
  validate: isRequest,
  invalidRequestMessage: 'Invalid Argon2id request payload.',
  defaultErrorMessage: 'Argon2id key derivation failed in worker.',
  handle: async (req) => {
    let derived: Uint8Array | null = null;
    try {
      derived = await argon2id({
        password: req.passphrase,
        salt: req.salt,
        parallelism: req.parallelism,
        iterations: req.iterations,
        memorySize: req.memoryKiB,
        hashLength: 32,
        outputType: 'binary',
      });

      const keyCopy = new Uint8Array(derived.byteLength);
      keyCopy.set(derived);
      return { data: keyCopy, transfer: [keyCopy.buffer] };
    } finally {
      derived?.fill(0);
      req.salt.fill(0);
    }
  },
});
