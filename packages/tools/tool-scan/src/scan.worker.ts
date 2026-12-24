import {
  computeRectifiedDimensions,
  dewarpRgba,
  normalizedQuadToPixels,
  type QuadCorners,
  type ScanFilterMode,
  type ScanPagePreset,
} from './homography.ts';
import { applyScanFilter } from './scan-filters.ts';

export interface ScanWorkerRequest {
  readonly srcRgba: Uint8ClampedArray;
  readonly srcWidth: number;
  readonly srcHeight: number;
  readonly quadNorm: QuadCorners;
  readonly preset: ScanPagePreset;
  readonly filterMode: ScanFilterMode;
  readonly contrast: number;
  readonly isMobile: boolean;
  readonly maxLongEdge?: number;
}

export interface ScanWorkerResult {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly wasClamped: boolean;
}

export function processScanPayload(
  req: ScanWorkerRequest,
  onProgress?: (percent: number) => void,
): ScanWorkerResult {
  const quadPx = normalizedQuadToPixels(req.quadNorm, req.srcWidth, req.srcHeight);
  const dims = computeRectifiedDimensions(quadPx, req.preset, {
    isMobile: req.isMobile,
    maxLongEdge: req.maxLongEdge,
  });

  onProgress?.(20);
  const dewarped = dewarpRgba(
    req.srcRgba,
    req.srcWidth,
    req.srcHeight,
    quadPx,
    dims.width,
    dims.height,
  );

  onProgress?.(65);
  const filtered = applyScanFilter(dewarped, dims.width, dims.height, req.filterMode, {
    contrast: req.contrast,
  });

  onProgress?.(100);
  return {
    rgba: filtered,
    width: dims.width,
    height: dims.height,
    wasClamped: dims.wasClamped,
  };
}

function isScanWorkerRequest(value: unknown): value is ScanWorkerRequest {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'srcRgba' in value &&
    value.srcRgba instanceof Uint8ClampedArray &&
    'srcWidth' in value &&
    typeof value.srcWidth === 'number' &&
    'srcHeight' in value &&
    typeof value.srcHeight === 'number' &&
    'quadNorm' in value &&
    Array.isArray(value.quadNorm) &&
    value.quadNorm.length === 4 &&
    'preset' in value &&
    typeof value.preset === 'string' &&
    'filterMode' in value &&
    typeof value.filterMode === 'string' &&
    'contrast' in value &&
    typeof value.contrast === 'number' &&
    'isMobile' in value &&
    typeof value.isMobile === 'boolean'
  );
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.addEventListener('message', (event: MessageEvent<unknown>) => {
    try {
      if (!isScanWorkerRequest(event.data)) {
        self.postMessage(
          {
            type: 'error',
            message: 'Invalid perspective scan payload.',
          },
          { transfer: [] },
        );
        return;
      }

      const result = processScanPayload(event.data, (progress) => {
        self.postMessage({ type: 'progress', progress }, { transfer: [] });
      });

      const transferableRgba = new Uint8ClampedArray(result.rgba);
      self.postMessage(
        {
          type: 'result',
          data: {
            rgba: transferableRgba,
            width: result.width,
            height: result.height,
            wasClamped: result.wasClamped,
          },
        },
        { transfer: [transferableRgba.buffer] },
      );
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Perspective scan processing failed.';
      self.postMessage({ type: 'error', message }, { transfer: [] });
    }
  });
}
