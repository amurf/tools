import { hasWebpSignature, type ResolvedImageFormat } from './compress-utils.ts';

interface CompressWorkerRequest {
  readonly format: ResolvedImageFormat;
  readonly quality: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}

function isRequest(data: unknown): data is CompressWorkerRequest {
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

async function encodeJpeg(req: CompressWorkerRequest): Promise<Uint8Array> {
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

async function encodeWebp(req: CompressWorkerRequest): Promise<Uint8Array> {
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

async function encodePng(req: CompressWorkerRequest): Promise<Uint8Array> {
  // Strictly import the single-threaded oxipng build (zero SharedArrayBuffer).
  const [oxipng, { default: wasmUrl }] = await Promise.all([
    import('@jsquash/oxipng/codec/pkg/squoosh_oxipng.js'),
    import('@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm?url'),
  ]);
  await oxipng.default(wasmUrl);
  // Map quality slider loosely to OxiPNG optimization level (1..3 keeps mobile responsive)
  const level = req.quality <= 65 ? 3 : req.quality <= 85 ? 2 : 1;
  const encoded = oxipng.optimise_raw(req.rgba, req.width, req.height, level, false, true);
  const copy = new Uint8Array(encoded.byteLength);
  copy.set(encoded);
  return copy;
}

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  void (async () => {
    try {
      if (!isRequest(event.data)) {
        self.postMessage(
          { type: 'error', message: 'Invalid image compression worker request.' },
          { transfer: [] },
        );
        return;
      }

      let output: Uint8Array;
      switch (event.data.format) {
        case 'jpeg':
          output = await encodeJpeg(event.data);
          break;
        case 'webp':
          output = await encodeWebp(event.data);
          break;
        case 'png':
          output = await encodePng(event.data);
          break;
      }

      self.postMessage({ type: 'result', data: output }, { transfer: [output.buffer] });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'WASM image encoder failed in worker.';
      self.postMessage({ type: 'error', message }, { transfer: [] });
    }
  })();
});
