import { HeavyAssetLoadError, loadCachedAssetBytes, toExactArrayBuffer } from '@suite/core';
import { normalizeU2NetOutputToMask, U2NETP_INPUT_SIZE } from './matte-math.ts';

interface BgWorkerRequest {
  readonly tensorData: Float32Array;
  readonly modelSize: number;
  readonly modelUrl: string;
  readonly ortWasmUrl: string;
}

function isBgWorkerRequest(data: unknown): data is BgWorkerRequest {
  if (typeof data !== 'object' || data === null) return false;
  return (
    'tensorData' in data &&
    data.tensorData instanceof Float32Array &&
    'modelSize' in data &&
    typeof data.modelSize === 'number' &&
    'modelUrl' in data &&
    typeof data.modelUrl === 'string' &&
    'ortWasmUrl' in data &&
    typeof data.ortWasmUrl === 'string'
  );
}

async function runSegmentation(req: BgWorkerRequest): Promise<{
  readonly mask: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}> {
  const size = req.modelSize || U2NETP_INPUT_SIZE;
  self.postMessage({ type: 'progress', progress: 0.15 });

  const [ort, wasmBytes, modelBytes] = await Promise.all([
    import('onnxruntime-web/wasm'),
    loadCachedAssetBytes(req.ortWasmUrl, { label: 'ONNX Runtime WASM' }),
    loadCachedAssetBytes(req.modelUrl, { label: 'segmentation model' }),
  ]);

  self.postMessage({ type: 'progress', progress: 0.4 });

  // Single-threaded WASM inside this ephemeral Worker: zero sub-workers, zero proxy worker, zero CDN.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmBinary = toExactArrayBuffer(wasmBytes);

  const session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });

  try {
    self.postMessage({ type: 'progress', progress: 0.65 });
    const inputName = session.inputNames[0];
    const outputName = session.outputNames[0];
    if (!inputName || !outputName) {
      throw new Error('Segmentation model is missing expected input/output tensors.');
    }

    const inputTensor = new ort.Tensor('float32', req.tensorData, [1, 3, size, size]);
    const outputs = await session.run({ [inputName]: inputTensor });
    const rawTensor = outputs[outputName];
    if (!rawTensor) {
      throw new Error('Segmentation model returned no alpha map.');
    }

    const rawData = rawTensor.data;
    if (!(rawData instanceof Float32Array)) {
      throw new Error('Segmentation model returned unexpected tensor dtype.');
    }

    self.postMessage({ type: 'progress', progress: 0.92 });
    const mask = normalizeU2NetOutputToMask(rawData);
    return { mask, width: size, height: size };
  } finally {
    await session.release();
  }
}

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  void (async () => {
    try {
      if (!isBgWorkerRequest(event.data)) {
        self.postMessage({ type: 'error', message: 'Invalid segmentation worker request.' });
        return;
      }

      const result = await runSegmentation(event.data);
      self.postMessage(
        {
          type: 'result',
          data: {
            mask: result.mask,
            width: result.width,
            height: result.height,
          },
        },
        { transfer: [result.mask.buffer] },
      );
    } catch (error: unknown) {
      const message =
        error instanceof HeavyAssetLoadError
          ? `HEAVY_ASSET_UNAVAILABLE: ${error.message}`
          : error instanceof Error
            ? error.message
            : 'Local background segmentation failed.';
      self.postMessage({ type: 'error', message });
    }
  })();
});
