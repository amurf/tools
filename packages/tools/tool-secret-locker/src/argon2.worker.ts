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

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  void (async () => {
    try {
      if (!isRequest(event.data)) {
        self.postMessage(
          { type: 'error', message: 'Invalid Argon2id request payload.' },
          { transfer: [] },
        );
        return;
      }

      const derived = await argon2id({
        password: event.data.passphrase,
        salt: event.data.salt,
        parallelism: event.data.parallelism,
        iterations: event.data.iterations,
        memorySize: event.data.memoryKiB,
        hashLength: 32,
        outputType: 'binary',
      });

      const keyCopy = new Uint8Array(derived.byteLength);
      keyCopy.set(derived);
      self.postMessage({ type: 'result', data: keyCopy }, { transfer: [keyCopy.buffer] });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Argon2id key derivation failed in worker.';
      self.postMessage({ type: 'error', message }, { transfer: [] });
    }
  })();
});
