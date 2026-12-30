import {
  createEphemeralWorkerRunner,
  WorkerRunnerError,
  type EphemeralWorkerRunner,
  type WorkerLike,
} from '@suite/core';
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
  /** Optional custom worker factory (primarily for unit tests). */
  readonly createWorker?: () => WorkerLike;
}

function parseOcrResult(raw: unknown): OcrRecognitionResult {
  if (
    typeof raw === 'object' &&
    raw !== null &&
    'text' in raw &&
    'confidence' in raw &&
    typeof raw.text === 'string' &&
    typeof raw.confidence === 'number'
  ) {
    return {
      text: raw.text,
      confidence: raw.confidence,
    };
  }
  throw new Error('OCR worker returned an invalid recognition result.');
}

function classifyOcrWorkerError(error: unknown): OcrEngineError {
  if (error instanceof OcrEngineError) {
    return error;
  }
  if (
    error instanceof WorkerRunnerError &&
    (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED')
  ) {
    return new OcrEngineError('CANCELLED', 'OCR extraction cancelled.');
  }

  if (
    error instanceof WorkerRunnerError &&
    (error.workerCode === 'HEAVY_ASSET_UNAVAILABLE' ||
      error.workerCode === 'OFFLINE_UNCACHED' ||
      error.workerCode === 'INVALID_URL')
  ) {
    return new OcrEngineError(
      'HEAVY_ASSET_UNAVAILABLE',
      'The English OCR engine and language data are not cached offline yet. Connect once (or download OCR in About) and retry.',
    );
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  if (
    /HEAVY_ASSET_UNAVAILABLE|OFFLINE_UNCACHED|INVALID_ASSET_URL|failed to fetch|failed to load|networkerror|instantiate|worker failed/i.test(
      rawMessage,
    )
  ) {
    return new OcrEngineError(
      'HEAVY_ASSET_UNAVAILABLE',
      'The English OCR engine and language data are not cached offline yet. Connect once (or download OCR in About) and retry.',
    );
  }

  return new OcrEngineError(
    'PROCESSING_FAILED',
    rawMessage || 'Could not extract text from this image locally.',
  );
}

/**
 * Ephemeral single-threaded Tesseract LSTM WebAssembly runner.
 * Spawns a fresh module Worker per OCR page and terminates it immediately on
 * completion, cancel, error, or dispose so WASM linear memory is reclaimed.
 */
export function createOcrRunner(options: CreateOcrRunnerOptions = {}): OcrRunner {
  const workerFactory =
    options.createWorker ??
    (() => new Worker(new URL('./ocr.worker.ts', import.meta.url), { type: 'module' }));

  const runner: EphemeralWorkerRunner<OcrWorkerPayload, OcrRecognitionResult> =
    createEphemeralWorkerRunner(workerFactory, parseOcrResult);

  async function recognizeRgba(
    input: RecognizeRgbaInput,
    callOptions?: RecognizeRgbaOptions,
  ): Promise<OcrRecognitionResult> {
    const rgbaCopy = new Uint8ClampedArray(input.rgba.byteLength);
    rgbaCopy.set(input.rgba);

    try {
      return await runner.run(
        {
          rgba: rgbaCopy,
          width: input.width,
          height: input.height,
          wasmUrl: getOcrWasmUrl(),
          trainedDataUrl: OCR_TRAINEDDATA_URL,
          dpi: input.dpi ?? 150,
        },
        {
          transfer: [rgbaCopy.buffer],
          onProgress: callOptions?.onProgress,
          signal: callOptions?.signal,
        },
      );
    } catch (error: unknown) {
      throw classifyOcrWorkerError(error);
    }
  }

  return {
    recognizeRgba,
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
