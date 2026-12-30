import { bindEphemeralWorkerHandler, isRecord } from '@tools/core';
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
  const rgba = applyScanFilter(dewarped, dims.width, dims.height, req.filterMode, {
    contrast: req.contrast,
  });
  onProgress?.(100);
  return { rgba, width: dims.width, height: dims.height, wasClamped: dims.wasClamped };
}

const isScanWorkerRequest = (v: unknown): v is ScanWorkerRequest =>
  isRecord(v) &&
  v.srcRgba instanceof Uint8ClampedArray &&
  typeof v.srcWidth === 'number' &&
  typeof v.srcHeight === 'number' &&
  Array.isArray(v.quadNorm) &&
  v.quadNorm.length === 4 &&
  typeof v.preset === 'string' &&
  typeof v.filterMode === 'string' &&
  typeof v.contrast === 'number' &&
  typeof v.isMobile === 'boolean';

bindEphemeralWorkerHandler<ScanWorkerRequest, ScanWorkerResult>({
  validate: isScanWorkerRequest,
  invalidRequestMessage: 'Invalid perspective scan payload.',
  defaultErrorMessage: 'Perspective scan processing failed.',
  handle: (req, ctx) => {
    const res = processScanPayload(req, ctx.reportProgress);
    const rgba = new Uint8ClampedArray(res.rgba);
    return { data: { ...res, rgba }, transfer: [rgba.buffer] };
  },
});
