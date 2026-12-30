import { bindEphemeralWorkerHandler } from '@suite/core';
import { hasWebpSignature, type ImageCodecFormat } from './canvas-clamping.ts';

interface ImageCodecWorkerRequest {
  readonly format: ImageCodecFormat;
  readonly quality: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}

function isRequest(data: unknown): data is ImageCodecWorkerRequest {
  if (typeof data !== 'object' || data === null) return false;
  return (
    'format' in data &&
    (data.format === 'jpeg' || data.format === 'png' || data.format === 'webp') &&
    'quality' in data &&
    typeof data.quality === 'number' &&
    'width' in data &&
    typeof data.width === 'number' &&
    'height' in data &&
    typeof data.height === 'number' &&
    'rgba' in data &&
    data.rgba instanceof Uint8ClampedArray
  );
}

async function encodeJpeg(req: ImageCodecWorkerRequest): Promise<Uint8Array> {
  const [{ default: mozjpegFactory }, { defaultOptions }, { default: wasmUrl }] = await Promise.all(
    [
      import('@jsquash/jpeg/codec/enc/mozjpeg_enc.js'),
      import('@jsquash/jpeg/meta.js'),
      import('@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?url'),
    ],
  );
  const mod = await mozjpegFactory({
    noInitialRun: true,
    locateFile: () => wasmUrl,
  });
  const encoded = mod.encode(req.rgba, req.width, req.height, {
    ...defaultOptions,
    quality: Math.max(1, Math.min(100, Math.round(req.quality))),
  });
  if (!encoded) {
    throw new Error('MozJPEG encoder returned empty output.');
  }
  const copy = new Uint8Array(encoded.byteLength);
  copy.set(encoded);
  return copy;
}

async function encodeWebp(req: ImageCodecWorkerRequest): Promise<Uint8Array> {
  const [{ default: webpFactory }, { defaultOptions }, { default: wasmUrl }] = await Promise.all([
    import('@jsquash/webp/codec/enc/webp_enc.js'),
    import('@jsquash/webp/meta.js'),
    import('@jsquash/webp/codec/enc/webp_enc.wasm?url'),
  ]);
  const mod = await webpFactory({
    noInitialRun: true,
    locateFile: () => wasmUrl,
  });
  const encoded = mod.encode(req.rgba, req.width, req.height, {
    ...defaultOptions,
    quality: Math.max(1, Math.min(100, Math.round(req.quality))),
  });
  if (!encoded) {
    throw new Error('WebP encoder returned empty output.');
  }
  const copy = new Uint8Array(encoded.byteLength);
  copy.set(encoded);
  if (!hasWebpSignature(copy)) {
    throw new Error('WebP encoder produced invalid RIFF/WEBP output.');
  }
  return copy;
}

async function encodePng(req: ImageCodecWorkerRequest): Promise<Uint8Array> {
  // Strictly import the single-threaded oxipng build (zero SharedArrayBuffer).
  const [oxipng, { default: wasmUrl }] = await Promise.all([
    import('@jsquash/oxipng/codec/pkg/squoosh_oxipng.js'),
    import('@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm?url'),
  ]);
  await oxipng.default(wasmUrl);
  const level = req.quality <= 65 ? 3 : req.quality <= 85 ? 2 : 1;
  const encoded = oxipng.optimise_raw(req.rgba, req.width, req.height, level, false, true);
  const copy = new Uint8Array(encoded.byteLength);
  copy.set(encoded);
  return copy;
}

bindEphemeralWorkerHandler<ImageCodecWorkerRequest, Uint8Array>({
  validate: isRequest,
  invalidRequestMessage: 'Invalid image codec worker request.',
  defaultErrorMessage: 'WASM image encoder failed in worker.',
  handle: async (req) => {
    let output: Uint8Array;
    switch (req.format) {
      case 'jpeg':
        output = await encodeJpeg(req);
        break;
      case 'webp':
        output = await encodeWebp(req);
        break;
      case 'png':
        output = await encodePng(req);
        break;
    }
    return { data: output, transfer: [output.buffer] };
  },
});
