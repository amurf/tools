import {
  HeavyAssetLoadError,
  bindEphemeralWorkerHandler,
  isRecord,
  loadCachedAssetBytes,
  toExactArrayBuffer,
} from '@tools/core';
import { normalizeU2NetOutputToMask, U2NETP_INPUT_SIZE } from './matte-math.ts';

interface BgWorkerRequest {
  readonly tensorData: Float32Array;
  readonly modelSize: number;
  readonly modelUrl: string;
  readonly ortWasmUrl: string;
}
interface BgWorkerResult {
  readonly mask: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

const isBgWorkerRequest = (data: unknown): data is BgWorkerRequest =>
  isRecord(data) &&
  data.tensorData instanceof Float32Array &&
  typeof data.modelSize === 'number' &&
  typeof data.modelUrl === 'string' &&
  typeof data.ortWasmUrl === 'string';

async function runSegmentation(
  req: BgWorkerRequest,
  reportProgress: (progress: number) => void,
): Promise<BgWorkerResult> {
  const size = req.modelSize || U2NETP_INPUT_SIZE;
  reportProgress(0.15);

  const [ort, wasmBytes, modelBytes] = await Promise.all([
    import('onnxruntime-web/wasm'),
    loadCachedAssetBytes(req.ortWasmUrl, { label: 'ONNX Runtime WASM' }),
    loadCachedAssetBytes(req.modelUrl, { label: 'segmentation model' }),
  ]);
  reportProgress(0.4);

  // Single-threaded WASM inside ephemeral Worker: zero sub-workers, zero proxy worker, zero CDN.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmBinary = toExactArrayBuffer(wasmBytes);

  const session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  try {
    reportProgress(0.65);
    const inputName = session.inputNames[0];
    const outputName = session.outputNames[0];
    if (!inputName || !outputName) {
      throw new Error('Segmentation model is missing expected input/output tensors.');
    }
    const outputs = await session.run({
      [inputName]: new ort.Tensor('float32', req.tensorData, [1, 3, size, size]),
    });
    const rawData = outputs[outputName]?.data;
    if (!(rawData instanceof Float32Array)) {
      throw new Error('Segmentation model returned unexpected tensor output.');
    }
    reportProgress(0.92);
    return { mask: normalizeU2NetOutputToMask(rawData), width: size, height: size };
  } finally {
    await session.release();
  }
}

bindEphemeralWorkerHandler<BgWorkerRequest, BgWorkerResult>({
  validate: isBgWorkerRequest,
  invalidRequestMessage: 'Invalid segmentation worker request.',
  defaultErrorMessage: 'Local background segmentation failed.',
  mapError: (err) =>
    err instanceof HeavyAssetLoadError
      ? {
          code: err.code === 'OFFLINE_UNCACHED' ? 'OFFLINE_UNCACHED' : 'HEAVY_ASSET_UNAVAILABLE',
          message: err.message,
        }
      : { message: err instanceof Error ? err.message : 'Local background segmentation failed.' },
  handle: async (req, ctx) => {
    const data = await runSegmentation(req, ctx.reportProgress);
    return { data, transfer: [data.mask.buffer] };
  },
});
