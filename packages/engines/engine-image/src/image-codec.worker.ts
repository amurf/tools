import { bindEphemeralWorkerHandler, clampNumber, isRecord } from '@tools/core';
import { hasWebpSignature, type ImageCodecFormat } from './canvas-clamping.ts';

type ImageCodecWorkerRequest = {
  readonly format: ImageCodecFormat;
  readonly quality: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
};
type JsquashFactory = (opts?: {
  noInitialRun?: boolean;
  locateFile?: (p: string) => string;
}) => Promise<{
  encode(d: Uint8ClampedArray, w: number, h: number, o: Record<string, unknown>): Uint8Array | null;
}>;

const isRequest = (d: unknown): d is ImageCodecWorkerRequest =>
  isRecord(d) &&
  (d.format === 'jpeg' || d.format === 'png' || d.format === 'webp') &&
  typeof d.quality === 'number' &&
  typeof d.width === 'number' &&
  typeof d.height === 'number' &&
  d.rgba instanceof Uint8ClampedArray;

async function runJsquash(
  factory: JsquashFactory,
  defaults: object,
  wasmUrl: string,
  req: ImageCodecWorkerRequest,
  label: string,
): Promise<Uint8Array> {
  const mod = await factory({ noInitialRun: true, locateFile: () => wasmUrl });
  const encoded = mod.encode(req.rgba, req.width, req.height, {
    ...defaults,
    quality: clampNumber(Math.round(req.quality), 1, 100),
  });
  if (!encoded) throw new Error(`${label} encoder returned empty output.`);
  return encoded.slice();
}

async function encodeImage(req: ImageCodecWorkerRequest): Promise<Uint8Array> {
  if (req.format === 'jpeg') {
    const [{ default: f }, { defaultOptions }, { default: url }] = await Promise.all([
      import('@jsquash/jpeg/codec/enc/mozjpeg_enc.js'),
      import('@jsquash/jpeg/meta.js'),
      import('@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?url'),
    ]);
    return runJsquash(f, defaultOptions, url, req, 'MozJPEG');
  }
  if (req.format === 'webp') {
    const [{ default: f }, { defaultOptions }, { default: url }] = await Promise.all([
      import('@jsquash/webp/codec/enc/webp_enc.js'),
      import('@jsquash/webp/meta.js'),
      import('@jsquash/webp/codec/enc/webp_enc.wasm?url'),
    ]);
    const copy = await runJsquash(f, defaultOptions, url, req, 'WebP');
    if (!hasWebpSignature(copy)) throw new Error('WebP encoder produced invalid RIFF/WEBP output.');
    return copy;
  }
  // Single-threaded oxipng build (zero SharedArrayBuffer).
  const [oxipng, { default: url }] = await Promise.all([
    import('@jsquash/oxipng/codec/pkg/squoosh_oxipng.js'),
    import('@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm?url'),
  ]);
  await oxipng.default(url);
  const level = req.quality <= 65 ? 3 : req.quality <= 85 ? 2 : 1;
  return oxipng.optimise_raw(req.rgba, req.width, req.height, level, false, true).slice();
}

bindEphemeralWorkerHandler<ImageCodecWorkerRequest, Uint8Array>({
  validate: isRequest,
  invalidRequestMessage: 'Invalid image codec worker request.',
  defaultErrorMessage: 'WASM image encoder failed in worker.',
  handle: async (req) => {
    const data = await encodeImage(req);
    return { data, transfer: [data.buffer] };
  },
});
