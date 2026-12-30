import {
  createEphemeralWorkerRunner,
  isRecord,
  WorkerRunnerError,
  type WorkerLike,
} from '@tools/core';
import { resolveOrtWasmUrl, U2NETP_MODEL_URL } from './bg-assets.ts';
import { preprocessRgbaToU2NetTensor, U2NETP_INPUT_SIZE } from './matte-math.ts';

export type BgInferenceErrorCode =
  | 'OFFLINE_UNCACHED'
  | 'CANCELLED'
  | 'INFERENCE_FAILED'
  | 'INVALID_IMAGE';

export class BgInferenceError extends Error {
  readonly code: BgInferenceErrorCode;
  constructor(code: BgInferenceErrorCode, message: string) {
    super(message);
    this.name = 'BgInferenceError';
    this.code = code;
  }
}

export interface SegmentationInput {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly onProgress?: (progress: number) => void;
}
export interface SegmentationMaskResult {
  readonly mask: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}
export interface BgInferenceRunner {
  readonly segment: (input: SegmentationInput) => Promise<SegmentationMaskResult>;
  readonly cancel: () => void;
  readonly dispose: () => void;
}
export interface CreateBgInferenceRunnerOptions {
  readonly createWorker?: () => WorkerLike;
  readonly modelUrl?: string;
  readonly ortWasmUrl?: string;
}

interface BgWorkerPayload {
  readonly tensorData: Float32Array;
  readonly modelSize: number;
  readonly modelUrl: string;
  readonly ortWasmUrl: string;
}

function parseSegmentationResult(raw: unknown): SegmentationMaskResult {
  if (
    !isRecord(raw) ||
    !(raw.mask instanceof Uint8ClampedArray) ||
    typeof raw.width !== 'number' ||
    typeof raw.height !== 'number'
  ) {
    throw new Error('Worker segmentation payload has invalid fields.');
  }
  return { mask: raw.mask, width: raw.width, height: raw.height };
}

function mapSegmentError(err: unknown): BgInferenceError {
  if (err instanceof BgInferenceError) return err;
  if (err instanceof WorkerRunnerError) {
    if (err.code === 'WORKER_CANCELLED' || err.code === 'WORKER_DISPOSED') {
      return new BgInferenceError('CANCELLED', 'Background removal cancelled.');
    }
    if (err.workerCode === 'OFFLINE_UNCACHED' || err.workerCode === 'HEAVY_ASSET_UNAVAILABLE') {
      return new BgInferenceError(
        'OFFLINE_UNCACHED',
        'Background removal model needs a one-time download while online.',
      );
    }
    return new BgInferenceError('INFERENCE_FAILED', err.message);
  }
  return new BgInferenceError(
    'INFERENCE_FAILED',
    err instanceof Error ? err.message : 'Local background segmentation failed.',
  );
}

/** Ephemeral Worker inference adapter for `onnxruntime-web` u2netp segmentation. */
export function createBgInferenceRunner(
  options: CreateBgInferenceRunnerOptions = {},
): BgInferenceRunner {
  const modelUrl = options.modelUrl ?? U2NETP_MODEL_URL;
  const ortWasmUrl = options.ortWasmUrl ?? resolveOrtWasmUrl();
  const runner = createEphemeralWorkerRunner<BgWorkerPayload, SegmentationMaskResult>(
    options.createWorker ??
      (() => new Worker(new URL('./bg.worker.ts', import.meta.url), { type: 'module' })),
    parseSegmentationResult,
  );

  return {
    async segment(input: SegmentationInput): Promise<SegmentationMaskResult> {
      if (
        input.width <= 0 ||
        input.height <= 0 ||
        input.rgba.length < input.width * input.height * 4
      ) {
        throw new BgInferenceError(
          'INVALID_IMAGE',
          'Image dimensions or pixel buffer are invalid.',
        );
      }
      const tensorData = preprocessRgbaToU2NetTensor(
        input.rgba,
        input.width,
        input.height,
        U2NETP_INPUT_SIZE,
      );
      try {
        return await runner.run(
          { tensorData, modelSize: U2NETP_INPUT_SIZE, modelUrl, ortWasmUrl },
          { transfer: [tensorData.buffer], onProgress: input.onProgress },
        );
      } catch (err: unknown) {
        throw mapSegmentError(err);
      }
    },
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
