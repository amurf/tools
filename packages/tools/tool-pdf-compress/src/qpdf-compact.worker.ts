interface QpdfFsLike {
  readonly writeFile: (path: string, data: Uint8Array) => void;
  readonly readFile: (path: string) => Uint8Array;
  readonly unlink: (path: string) => void;
}

interface QpdfRuntimeInstance {
  readonly callMain: (args: string[]) => number;
  readonly FS: QpdfFsLike;
}

type QpdfModuleFactory = (options: {
  readonly locateFile: () => string;
  readonly wasmBinary?: Uint8Array;
  readonly noInitialRun?: boolean;
}) => Promise<QpdfRuntimeInstance>;

interface QpdfWorkerRequest {
  readonly bytes: Uint8Array;
}

function isRequest(data: unknown): data is QpdfWorkerRequest {
  if (typeof data !== 'object' || data === null) return false;
  return 'bytes' in data && data.bytes instanceof Uint8Array;
}

function isQpdfFactory(value: unknown): value is QpdfModuleFactory {
  return typeof value === 'function';
}

function resolveQpdfFactory(mod: unknown): QpdfModuleFactory {
  if (isQpdfFactory(mod)) return mod;
  if (typeof mod === 'object' && mod !== null && 'default' in mod) {
    const first = mod.default;
    if (isQpdfFactory(first)) return first;
    if (typeof first === 'object' && first !== null && 'default' in first) {
      const nested = first.default;
      if (isQpdfFactory(nested)) return nested;
    }
  }
  throw new Error('WASM_UNAVAILABLE: Could not resolve QPDF module factory.');
}

function hasPdfHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

async function compactPdfInWorker(inputBytes: Uint8Array): Promise<Uint8Array> {
  let qpdf: QpdfRuntimeInstance;
  try {
    const [qpdfMod, wasmUrlMod] = await Promise.all([
      import('@neslinesli93/qpdf-wasm'),
      import('@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url'),
    ]);
    const factory = resolveQpdfFactory(qpdfMod);
    const wasmUrl = wasmUrlMod.default;

    // Pre-verify and load WASM bytes once so offline uncached failures throw WASM_UNAVAILABLE
    // cleanly and Emscripten reuses `wasmBinary` without double-fetching `qpdf.wasm`.
    const probe = await fetch(wasmUrl, { credentials: 'same-origin' });
    if (!probe.ok) {
      throw new Error(`HTTP ${probe.status} loading qpdf.wasm`);
    }
    const wasmBinary = new Uint8Array(await probe.arrayBuffer());

    qpdf = await factory({
      locateFile: () => wasmUrl,
      wasmBinary,
      noInitialRun: true,
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : 'Unable to load qpdf.wasm.';
    throw new Error(`WASM_UNAVAILABLE: ${detail}`, { cause: error });
  }

  const inputPath = '/in.pdf';
  const outputPath = '/out.pdf';

  try {
    qpdf.FS.writeFile(inputPath, inputBytes);
    const exitCode = qpdf.callMain([
      '--no-warn',
      '--object-streams=generate',
      '--compress-streams=y',
      '--decode-level=generalized',
      '--recompress-flate',
      '--compression-level=9',
      '--remove-unreferenced-resources=yes',
      '--coalesce-contents',
      inputPath,
      outputPath,
    ]);

    // QPDF returns 0 on clean success and 3 when output was produced with non-fatal warnings.
    if (exitCode !== 0 && exitCode !== 3) {
      throw new Error(`QPDF exited with code ${exitCode}.`);
    }

    const rawOut = qpdf.FS.readFile(outputPath);
    if (!hasPdfHeader(rawOut)) {
      throw new Error('QPDF produced invalid PDF output.');
    }

    // Copy out of WASM linear memory so the buffer can be safely transferred and worker terminated.
    const standalone = new Uint8Array(rawOut.byteLength);
    standalone.set(rawOut);
    return standalone;
  } finally {
    try {
      qpdf.FS.unlink(inputPath);
    } catch {
      // ignore cleanup miss
    }
    try {
      qpdf.FS.unlink(outputPath);
    } catch {
      // ignore cleanup miss
    }
  }
}

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  void (async () => {
    try {
      if (!isRequest(event.data)) {
        self.postMessage(
          { type: 'error', message: 'Invalid QPDF worker request.' },
          { transfer: [] },
        );
        return;
      }

      const output = await compactPdfInWorker(event.data.bytes);
      self.postMessage({ type: 'result', data: output }, { transfer: [output.buffer] });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'QPDF compaction failed in Web Worker.';
      self.postMessage({ type: 'error', message }, { transfer: [] });
    }
  })();
});
