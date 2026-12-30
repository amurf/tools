import { bindEphemeralWorkerHandler } from '@tools/core';
import {
  detectVerticalOverlapRgba,
  type OverlapDetectResult,
  type OverlapWorkerRequest,
} from './overlap-detector.ts';

function isOverlapWorkerRequest(raw: unknown): raw is OverlapWorkerRequest {
  if (typeof raw !== 'object' || raw === null) return false;
  return (
    'upperRgba' in raw &&
    raw.upperRgba instanceof ArrayBuffer &&
    'upperWidth' in raw &&
    typeof raw.upperWidth === 'number' &&
    'upperHeight' in raw &&
    typeof raw.upperHeight === 'number' &&
    'lowerRgba' in raw &&
    raw.lowerRgba instanceof ArrayBuffer &&
    'lowerWidth' in raw &&
    typeof raw.lowerWidth === 'number' &&
    'lowerHeight' in raw &&
    typeof raw.lowerHeight === 'number' &&
    'minOverlapPx' in raw &&
    typeof raw.minOverlapPx === 'number' &&
    'maxOverlapPx' in raw &&
    typeof raw.maxOverlapPx === 'number'
  );
}

bindEphemeralWorkerHandler<OverlapWorkerRequest, OverlapDetectResult>({
  validate: isOverlapWorkerRequest,
  invalidRequestMessage: 'Invalid overlap worker request.',
  defaultErrorMessage: 'Overlap detection failed.',
  handle: (req) => {
    const result = detectVerticalOverlapRgba(
      {
        rgba: new Uint8ClampedArray(req.upperRgba),
        width: req.upperWidth,
        height: req.upperHeight,
      },
      {
        rgba: new Uint8ClampedArray(req.lowerRgba),
        width: req.lowerWidth,
        height: req.lowerHeight,
      },
      {
        minOverlapPx: req.minOverlapPx,
        maxOverlapPx: req.maxOverlapPx,
      },
    );
    return { data: result };
  },
});
