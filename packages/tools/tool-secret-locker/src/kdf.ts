import {
  createEphemeralWorkerRunner,
  WorkerRunnerError,
  type EphemeralWorkerRunner,
} from '@suite/core';
import { SecretLockerError, type Argon2Params, type KeyDeriver } from './envelope.ts';

interface Argon2Request {
  readonly passphrase: string;
  readonly salt: Uint8Array;
  readonly memoryKiB: number;
  readonly iterations: number;
  readonly parallelism: number;
}

function parseKeyBytes(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array && raw.byteLength === 32) {
    return raw;
  }
  throw new Error('Argon2id worker returned an invalid key.');
}

export interface Argon2KeyRunner {
  readonly deriveKey: KeyDeriver;
  readonly cancel: () => void;
  readonly dispose: () => void;
}

/**
 * Runs hash-wasm Argon2id strictly inside an ephemeral Web Worker terminated
 * immediately after key derivation. Never downgrades to a weaker KDF.
 */
export function createArgon2KeyRunner(): Argon2KeyRunner {
  const runner: EphemeralWorkerRunner<Argon2Request, Uint8Array> = createEphemeralWorkerRunner(
    () => new Worker(new URL('./argon2.worker.ts', import.meta.url), { type: 'module' }),
    parseKeyBytes,
  );

  const deriveKey: KeyDeriver = async (
    passphrase: string,
    salt: Uint8Array,
    params: Argon2Params,
  ): Promise<Uint8Array> => {
    try {
      const saltCopy = new Uint8Array(salt.byteLength);
      saltCopy.set(salt);
      return await runner.run(
        {
          passphrase,
          salt: saltCopy,
          memoryKiB: params.memoryKiB,
          iterations: params.iterations,
          parallelism: params.parallelism,
        },
        { transfer: [saltCopy.buffer] },
      );
    } catch (error: unknown) {
      if (error instanceof WorkerRunnerError) {
        if (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED') {
          throw new SecretLockerError('CANCELLED', 'Key derivation cancelled.');
        }
        throw new SecretLockerError(
          'KDF_UNAVAILABLE',
          'Could not load the Argon2id encryption worker (it may need a one-time download while online). Retry when connected—Secret Locker never downgrades encryption.',
        );
      }
      throw new SecretLockerError(
        'KDF_UNAVAILABLE',
        'Could not run Argon2id key derivation. Retry when online.',
      );
    }
  };

  return {
    deriveKey,
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
