import {
  HeavyAssetLoadError,
  WorkerCodedError,
  bindEphemeralWorkerHandler,
  loadCachedAssetBytes,
} from '@suite/core';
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

function isOcrWorkerRequest(value: unknown): value is OcrWorkerRequest {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'rgba' in value &&
    value.rgba instanceof Uint8ClampedArray &&
    'width' in value &&
    typeof value.width === 'number' &&
    'height' in value &&
    typeof value.height === 'number' &&
    'wasmUrl' in value &&
    typeof value.wasmUrl === 'string' &&
    'trainedDataUrl' in value &&
    typeof value.trainedDataUrl === 'string'
  );
}

type RawFactoryFn = (options?: Record<string, unknown>) => Promise<unknown>;

function isRawFactory(value: unknown): value is RawFactoryFn {
  return typeof value === 'function';
}

function resolveRawFactory(mod: unknown): RawFactoryFn {
  if (isRawFactory(mod)) {
    return mod;
  }
  if (typeof mod === 'object' && mod !== null && 'default' in mod) {
    const first = mod.default;
    if (isRawFactory(first)) {
      return first;
    }
    if (typeof first === 'object' && first !== null && 'default' in first) {
      const nested = first.default;
      if (isRawFactory(nested)) {
        return nested;
      }
    }
  }
  throw new WorkerCodedError(
    'HEAVY_ASSET_UNAVAILABLE',
    'Could not resolve Tesseract LSTM core loader.',
  );
}

async function createWorkerCore(options: TesseractCoreInitOptions): Promise<TesseractCoreModule> {
  const coreMod: unknown = await import('tesseract.js-core/tesseract-core-lstm.js');
  const factory = resolveRawFactory(coreMod);
  const instance = await factory({
    wasmBinary: options.wasmBinary,
    TesseractProgress: options.TesseractProgress,
    print: options.print,
    printErr: options.printErr,
  });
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
    if (error instanceof WorkerCodedError) {
      return { code: error.code, message: error.message };
    }
    return {
      message: error instanceof Error ? error.message : 'OCR recognition failed in Web Worker.',
    };
  },
  handle: async (req, ctx) => {
    const { rgba, width, height, wasmUrl, trainedDataUrl, dpi } = req;
    const [wasmBinary, trainedData] = await Promise.all([
      loadCachedAssetBytes(wasmUrl, { label: 'OCR WebAssembly engine' }),
      loadCachedAssetBytes(trainedDataUrl, { label: 'English OCR language data' }),
    ]);

    const result = await runTesseractLstmOcr({
      image: { kind: 'rgba', rgba, width, height },
      wasmBinary,
      trainedData,
      dpi: dpi ?? 150,
      createCore: createWorkerCore,
      onProgress: ctx.reportProgress,
    });

    return { data: result };
  },
});
