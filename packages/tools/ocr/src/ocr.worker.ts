import {
  HeavyAssetLoadError,
  WorkerCodedError,
  bindEphemeralWorkerHandler,
  isRecord,
  loadCachedAssetBytes,
} from '@tools/core';
import {
  isTesseractCoreModule,
  runTesseractLstmOcr,
  type OcrRecognitionResult,
  type TesseractCoreInitOptions,
  type TesseractCoreModule,
} from './ocr-core.ts';

interface OcrWorkerRequest {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly wasmUrl: string;
  readonly trainedDataUrl: string;
  readonly dpi?: number;
}

type RawFactoryFn = (options?: Record<string, unknown>) => Promise<unknown>;

function isOcrWorkerRequest(value: unknown): value is OcrWorkerRequest {
  return (
    isRecord(value) &&
    value['rgba'] instanceof Uint8ClampedArray &&
    typeof value['width'] === 'number' &&
    typeof value['height'] === 'number' &&
    typeof value['wasmUrl'] === 'string' &&
    typeof value['trainedDataUrl'] === 'string'
  );
}

const isRawFactory = (value: unknown): value is RawFactoryFn => typeof value === 'function';

function resolveRawFactory(mod: unknown): RawFactoryFn {
  let cur: unknown = mod;
  for (let depth = 0; depth < 3; depth++) {
    if (isRawFactory(cur)) return cur;
    if (!isRecord(cur) || !('default' in cur)) break;
    cur = cur['default'];
  }
  throw new WorkerCodedError(
    'HEAVY_ASSET_UNAVAILABLE',
    'Could not resolve Tesseract LSTM core loader.',
  );
}

async function createWorkerCore(options: TesseractCoreInitOptions): Promise<TesseractCoreModule> {
  const factory = resolveRawFactory(await import('tesseract.js-core/tesseract-core-lstm.js'));
  const instance = await factory({ ...options });
  if (!isTesseractCoreModule(instance)) {
    throw new WorkerCodedError('HEAVY_ASSET_UNAVAILABLE', 'Invalid Tesseract LSTM module runtime.');
  }
  return instance;
}

bindEphemeralWorkerHandler<OcrWorkerRequest, OcrRecognitionResult>({
  validate: isOcrWorkerRequest,
  invalidRequestMessage: 'Invalid OCR worker request.',
  defaultErrorMessage: 'OCR recognition failed in Web Worker.',
  mapError: (error) => {
    if (error instanceof HeavyAssetLoadError) {
      return { code: 'HEAVY_ASSET_UNAVAILABLE', message: error.message };
    }
    if (error instanceof WorkerCodedError) return { code: error.code, message: error.message };
    return {
      message: error instanceof Error ? error.message : 'OCR recognition failed in Web Worker.',
    };
  },
  handle: async ({ rgba, width, height, wasmUrl, trainedDataUrl, dpi }, ctx) => {
    const [wasmBinary, trainedData] = await Promise.all([
      loadCachedAssetBytes(wasmUrl, { label: 'OCR WebAssembly engine' }),
      loadCachedAssetBytes(trainedDataUrl, { label: 'English OCR language data' }),
    ]);
    return {
      data: await runTesseractLstmOcr({
        image: { kind: 'rgba', rgba, width, height },
        wasmBinary,
        trainedData,
        dpi: dpi ?? 150,
        createCore: createWorkerCore,
        onProgress: ctx.reportProgress,
      }),
    };
  },
});
