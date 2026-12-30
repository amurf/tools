import { bindEphemeralWorkerHandler, isRecord } from '@tools/core';
import {
  detectVerticalOverlapRgba,
  type OverlapDetectResult,
  type OverlapWorkerRequest,
} from './overlap-detector.ts';

const NUMERIC_FIELDS = [
  'upperWidth',
  'upperHeight',
  'lowerWidth',
  'lowerHeight',
  'minOverlapPx',
  'maxOverlapPx',
] as const;

function isOverlapWorkerRequest(raw: unknown): raw is OverlapWorkerRequest {
  return (
    isRecord(raw) &&
    raw.upperRgba instanceof ArrayBuffer &&
    raw.lowerRgba instanceof ArrayBuffer &&
    NUMERIC_FIELDS.every((k) => typeof raw[k] === 'number')
  );
}

bindEphemeralWorkerHandler<OverlapWorkerRequest, OverlapDetectResult>({
  validate: isOverlapWorkerRequest,
  invalidRequestMessage: 'Invalid overlap worker request.',
  defaultErrorMessage: 'Overlap detection failed.',
  handle: (req) => ({
    data: detectVerticalOverlapRgba(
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
      { minOverlapPx: req.minOverlapPx, maxOverlapPx: req.maxOverlapPx },
    ),
  }),
});
