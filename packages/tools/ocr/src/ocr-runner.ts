import {
  createEphemeralWorkerRunner,
  isRecord,
  WorkerRunnerError,
  type WorkerLike,
} from '@tools/core';
import { getOcrWasmUrl, OCR_TRAINEDDATA_URL } from './ocr-assets.ts';
import type { OcrRecognitionResult } from './ocr-core.ts';

export type OcrErrorCode =
  | 'HEAVY_ASSET_UNAVAILABLE'
  | 'INVALID_INPUT'
  | 'ENCRYPTED_PDF'
  | 'CANCELLED'
  | 'PROCESSING_FAILED';

export class OcrEngineError extends Error {
  readonly code: OcrErrorCode;

  constructor(code: OcrErrorCode, message: string) {
    super(message);
    this.name = 'OcrEngineError';
    this.code = code;
  }
}

interface OcrWorkerPayload {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly wasmUrl: string;
  readonly trainedDataUrl: string;
  readonly dpi: number;
}

export interface RecognizeRgbaInput {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly dpi?: number;
}

export interface RecognizeRgbaOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: number) => void;
}

export interface OcrRunner {
  readonly recognizeRgba: (
    input: RecognizeRgbaInput,
    options?: RecognizeRgbaOptions,
  ) => Promise<OcrRecognitionResult>;
  readonly cancel: () => void;
  readonly dispose: () => void;
}

export interface CreateOcrRunnerOptions {
  readonly createWorker?: () => WorkerLike;
}

const OFFLINE_ASSET_MSG =
  'The English OCR engine and language data are not cached offline yet. Connect once (or download OCR in About) and retry.';
const ASSET_WORKER_CODES = new Set(['HEAVY_ASSET_UNAVAILABLE', 'OFFLINE_UNCACHED', 'INVALID_URL']);

function parseOcrResult(raw: unknown): OcrRecognitionResult {
  if (isRecord(raw) && typeof raw['text'] === 'string' && typeof raw['confidence'] === 'number') {
    return { text: raw['text'], confidence: raw['confidence'] };
  }
  throw new Error('OCR worker returned an invalid recognition result.');
}

function classifyOcrWorkerError(error: unknown): OcrEngineError {
  if (error instanceof OcrEngineError) return error;
  if (error instanceof WorkerRunnerError) {
    if (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED') {
      return new OcrEngineError('CANCELLED', 'OCR extraction cancelled.');
    }
    if (error.workerCode && ASSET_WORKER_CODES.has(error.workerCode)) {
      return new OcrEngineError('HEAVY_ASSET_UNAVAILABLE', OFFLINE_ASSET_MSG);
    }
  }
  const msg = error instanceof Error ? error.message : String(error);
  if (/failed to fetch|failed to load|networkerror|instantiate|worker failed/i.test(msg)) {
    return new OcrEngineError('HEAVY_ASSET_UNAVAILABLE', OFFLINE_ASSET_MSG);
  }
  return new OcrEngineError(
    'PROCESSING_FAILED',
    msg || 'Could not extract text from this image locally.',
  );
}

export function createOcrRunner(options: CreateOcrRunnerOptions = {}): OcrRunner {
  const runner = createEphemeralWorkerRunner<OcrWorkerPayload, OcrRecognitionResult>(
    options.createWorker ??
      (() => new Worker(new URL('./ocr.worker.ts', import.meta.url), { type: 'module' })),
    parseOcrResult,
  );

  return {
    async recognizeRgba(input, callOptions) {
      const rgba = new Uint8ClampedArray(input.rgba);
      try {
        return await runner.run(
          {
            rgba,
            width: input.width,
            height: input.height,
            wasmUrl: getOcrWasmUrl(),
            trainedDataUrl: OCR_TRAINEDDATA_URL,
            dpi: input.dpi ?? 150,
          },
          {
            transfer: [rgba.buffer],
            onProgress: callOptions?.onProgress,
            signal: callOptions?.signal,
          },
        );
      } catch (error: unknown) {
        throw classifyOcrWorkerError(error);
      }
    },
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
