import { createEphemeralWorkerRunner, WorkerRunnerError, type WorkerLike } from '@suite/core';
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
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Worker returned malformed segmentation payload.');
  }
  if (!('mask' in raw) || !('width' in raw) || !('height' in raw)) {
    throw new Error('Worker segmentation payload is missing fields.');
  }
  const { mask, width, height } = raw;
  if (
    !(mask instanceof Uint8ClampedArray) ||
    typeof width !== 'number' ||
    typeof height !== 'number'
  ) {
    throw new Error('Worker segmentation payload has invalid types.');
  }
  return { mask, width, height };
}

/**
 * Clean inference adapter wrapping `onnxruntime-web` behind a single-shot ephemeral Web Worker.
 * Terminates the Worker immediately after extracting the 320x320 alpha mask so WASM linear memory
 * is reclaimed right away while edge-feathering and backdrop compositing run on Canvas.
 */
export function createBgInferenceRunner(
  options: CreateBgInferenceRunnerOptions = {},
): BgInferenceRunner {
  const createWorker =
    options.createWorker ??
    (() => new Worker(new URL('./bg.worker.ts', import.meta.url), { type: 'module' }));
  const modelUrl = options.modelUrl ?? U2NETP_MODEL_URL;
  const ortWasmUrl = options.ortWasmUrl ?? resolveOrtWasmUrl();

  const runner = createEphemeralWorkerRunner<BgWorkerPayload, SegmentationMaskResult>(
    createWorker,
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
          {
            tensorData,
            modelSize: U2NETP_INPUT_SIZE,
            modelUrl,
            ortWasmUrl,
          },
          {
            transfer: [tensorData.buffer],
            onProgress: input.onProgress,
          },
        );
      } catch (error: unknown) {
        if (error instanceof WorkerRunnerError) {
          if (error.code === 'WORKER_CANCELLED' || error.code === 'WORKER_DISPOSED') {
            throw new BgInferenceError('CANCELLED', 'Background removal cancelled.');
          }
          if (
            error.workerCode === 'OFFLINE_UNCACHED' ||
            error.workerCode === 'HEAVY_ASSET_UNAVAILABLE' ||
            error.message.includes('OFFLINE_UNCACHED')
          ) {
            throw new BgInferenceError(
              'OFFLINE_UNCACHED',
              'Background removal model needs a one-time download while online.',
            );
          }
          throw new BgInferenceError('INFERENCE_FAILED', error.message);
        }
        if (error instanceof BgInferenceError) {
          throw error;
        }
        throw new BgInferenceError(
          'INFERENCE_FAILED',
          error instanceof Error ? error.message : 'Local background segmentation failed.',
        );
      }
    },

    cancel(): void {
      runner.cancel();
    },

    dispose(): void {
      runner.dispose();
    },
  };
}
