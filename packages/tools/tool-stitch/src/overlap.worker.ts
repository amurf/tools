import type { WorkerEnvelope } from '@suite/core';
import {
  detectVerticalOverlapRgba,
  type OverlapDetectResult,
  type OverlapWorkerRequest,
} from './overlap-detector.ts';

function post(envelope: WorkerEnvelope<OverlapDetectResult>): void {
  self.postMessage(envelope);
}

self.addEventListener('message', (event: MessageEvent<OverlapWorkerRequest>) => {
  try {
    const req = event.data;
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
    post({ type: 'result', data: result });
  } catch (err) {
    post({
      type: 'error',
      message: err instanceof Error ? err.message : 'Overlap detection failed.',
    });
  }
});
