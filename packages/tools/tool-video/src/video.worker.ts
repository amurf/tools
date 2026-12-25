/// <reference lib="webworker" />

import { handleInspect, handleTranscode } from './video-worker-handlers.ts';
import type { VideoWorkerRequest } from './video-worker-protocol.ts';

async function handleWorkerMessage(event: MessageEvent<VideoWorkerRequest>): Promise<void> {
  const payload = event.data;
  try {
    // Strictly lazy dynamic import inside the ephemeral Worker (zero static Shell/Tool load).
    const mb = await import('mediabunny');
    if (payload.kind === 'inspect') {
      const result = await handleInspect(mb, payload);
      self.postMessage({ type: 'result', data: result });
      return;
    }

    const result = await handleTranscode(mb, payload, (progress) => {
      self.postMessage({ type: 'progress', progress });
    });
    self.postMessage({ type: 'result', data: result }, [result.bytes.buffer]);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Video processing failed.';
    self.postMessage({ type: 'error', message });
  }
}

self.addEventListener('message', (event: MessageEvent<VideoWorkerRequest>) => {
  void handleWorkerMessage(event);
});
