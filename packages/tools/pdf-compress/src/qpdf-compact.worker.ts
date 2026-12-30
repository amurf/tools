import { WorkerCodedError, bindEphemeralWorkerHandler, isRecord } from '@tools/core';

type QpdfInstance = {
  readonly callMain: (args: string[]) => number;
  readonly FS: {
    readonly writeFile: (p: string, d: Uint8Array) => void;
    readonly readFile: (p: string) => Uint8Array;
    readonly unlink: (p: string) => void;
  };
};
type QpdfFactory = (opts: {
  readonly locateFile: () => string;
  readonly wasmBinary?: Uint8Array;
  readonly noInitialRun?: boolean;
}) => Promise<QpdfInstance>;
type QpdfReq = { readonly bytes: Uint8Array };

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;
const QPDF_FLAGS = [
  '--no-warn',
  '--object-streams=generate',
  '--compress-streams=y',
  '--decode-level=generalized',
  '--recompress-flate',
  '--compression-level=9',
  '--remove-unreferenced-resources=yes',
  '--coalesce-contents',
] as const;

const isRequest = (d: unknown): d is QpdfReq => isRecord(d) && d.bytes instanceof Uint8Array;
const isFactory = (v: unknown): v is QpdfFactory => typeof v === 'function';

function resolveFactory(mod: unknown): QpdfFactory {
  let cur: unknown = mod;
  for (let i = 0; i < 3; i += 1) {
    if (isFactory(cur)) return cur;
    if (!isRecord(cur) || !('default' in cur)) break;
    cur = cur.default;
  }
  throw new WorkerCodedError('WASM_UNAVAILABLE', 'Could not resolve QPDF module factory.');
}

async function compactPdfInWorker(inputBytes: Uint8Array): Promise<Uint8Array> {
  let qpdf: QpdfInstance;
  try {
    const [mod, urlMod] = await Promise.all([
      import('@neslinesli93/qpdf-wasm'),
      import('@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url'),
    ]);
    const wasmUrl = urlMod.default;
    const probe = await fetch(wasmUrl, { credentials: 'same-origin' });
    if (!probe.ok) throw new Error(`HTTP ${probe.status} loading qpdf.wasm`);
    qpdf = await resolveFactory(mod)({
      locateFile: () => wasmUrl,
      wasmBinary: new Uint8Array(await probe.arrayBuffer()),
      noInitialRun: true,
    });
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : 'Unable to load qpdf.wasm.';
    throw new WorkerCodedError('WASM_UNAVAILABLE', detail, { cause: err });
  }

  const [inPath, outPath] = ['/in.pdf', '/out.pdf'] as const;
  try {
    qpdf.FS.writeFile(inPath, inputBytes);
    const code = qpdf.callMain([...QPDF_FLAGS, inPath, outPath]);
    if (code !== 0 && code !== 3) throw new Error(`QPDF exited with code ${code}.`);
    const out = qpdf.FS.readFile(outPath);
    if (out.byteLength < 5 || !PDF_MAGIC.every((b, i) => out[i] === b))
      throw new Error('QPDF produced invalid PDF output.');
    return new Uint8Array(out);
  } finally {
    for (const p of [inPath, outPath]) {
      try {
        qpdf.FS.unlink(p);
      } catch {
        // ignore
      }
    }
  }
}

bindEphemeralWorkerHandler<QpdfReq, Uint8Array>({
  validate: isRequest,
  invalidRequestMessage: 'Invalid QPDF worker request.',
  defaultErrorMessage: 'QPDF compaction failed in Web Worker.',
  handle: async (req) => {
    const data = await compactPdfInWorker(req.bytes);
    return { data, transfer: [data.buffer] };
  },
});
