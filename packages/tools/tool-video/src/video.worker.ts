/// <reference lib="webworker" />

import type * as MediabunnyNamespace from 'mediabunny';
import type {
  VideoInspectRequest,
  VideoInspectResult,
  VideoTranscodeRequest,
  VideoTranscodeWorkerResult,
  VideoWorkerRequest,
} from './video-worker-protocol.ts';

type MediabunnyModule = typeof MediabunnyNamespace;

function countMetadataTags(tags: object): number {
  let count = 0;
  const entries: readonly [string, unknown][] = Object.entries(tags);
  for (const [key, value] of entries) {
    if (key === 'raw') {
      if (value && typeof value === 'object') {
        count += Object.keys(value).length;
      }
      continue;
    }
    if (value !== undefined && value !== null && value !== '') {
      count += 1;
    }
  }
  return count;
}

async function handleInspect(
  mb: MediabunnyModule,
  request: VideoInspectRequest,
): Promise<VideoInspectResult> {
  const input = new mb.Input({
    formats: [mb.MP4, mb.QTFF, mb.WEBM],
    source: new mb.BlobSource(request.file),
  });

  try {
    const canRead = await input.canRead();
    if (!canRead) {
      throw new Error('Unsupported or unreadable video file. Use MP4, MOV, or WebM.');
    }

    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      throw new Error('No video track found in this file.');
    }

    const [duration, width, height, videoCodec, audioTrack, format, tags] = await Promise.all([
      input.computeDuration(),
      videoTrack.getDisplayWidth(),
      videoTrack.getDisplayHeight(),
      videoTrack.getCodec(),
      input.getPrimaryAudioTrack(),
      input.getFormat(),
      input.getMetadataTags().catch(() => ({})),
    ]);

    const audioCodec = audioTrack ? await audioTrack.getCodec() : null;
    const containerFormat = format.name.toLowerCase();
    const metadataTagCount = countMetadataTags(tags);

    return {
      kind: 'inspected',
      duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
      width: Math.max(2, Math.round(width)),
      height: Math.max(2, Math.round(height)),
      videoCodec: videoCodec ?? null,
      hasAudio: audioTrack !== null,
      audioCodec: audioCodec ?? null,
      containerFormat,
      metadataTagCount,
    };
  } finally {
    input.dispose();
  }
}

async function handleTranscode(
  mb: MediabunnyModule,
  request: VideoTranscodeRequest,
): Promise<VideoTranscodeWorkerResult> {
  const input = new mb.Input({
    formats: [mb.MP4, mb.QTFF, mb.WEBM],
    source: new mb.BlobSource(request.file),
  });

  try {
    const target = new mb.BufferTarget();
    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });

    const discardAudio = request.muteAudio || !request.audioCodec;
    const videoOptions = {
      codec: request.videoCodec,
      width: request.width,
      height: request.height,
      fit: 'contain' as const,
      quality: new mb.Quality({
        bitrate: request.videoBitrateBps,
        bitrateMode: 'variable',
      }),
      forceTranscode: true,
      allowTransformationMetadata: false,
    };

    const audioOptions = discardAudio
      ? { discard: true as const }
      : {
          codec: request.audioCodec,
          quality: new mb.Quality({
            bitrate: request.audioBitrateBps,
          }),
          forceTranscode: true,
        };

    const conversion = await mb.Conversion.init({
      input,
      output,
      tracks: 'primary',
      trim: {
        start: request.startSec,
        end: request.endSec,
      },
      copy: false,
      tags: {},
      showWarnings: false,
      video: videoOptions,
      audio: audioOptions,
    });

    if (!conversion.isValid) {
      const reasons = conversion.discardedTracks.map((d) => d.reason).join(', ');
      throw new Error(
        reasons
          ? `Unable to encode this video in the current browser (${reasons}).`
          : 'Unable to encode this video with the selected settings.',
      );
    }

    let lastPostedPct = -1;
    conversion.onProgress = (progress: number) => {
      const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
      if (pct !== lastPostedPct) {
        lastPostedPct = pct;
        self.postMessage({ type: 'progress', progress: pct });
      }
    };

    await conversion.execute();

    const buffer = target.buffer;
    if (!buffer || buffer.byteLength === 0) {
      throw new Error('Video export produced an empty MP4 buffer.');
    }

    const bytes = new Uint8Array(buffer);
    const audioIncluded = conversion.utilizedTracks.some((track) => track.isAudioTrack());

    return {
      kind: 'transcoded',
      bytes,
      mime: 'video/mp4',
      width: request.width,
      height: request.height,
      duration: Math.max(0, request.endSec - request.startSec),
      audioIncluded,
    };
  } finally {
    input.dispose();
  }
}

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

    const result = await handleTranscode(mb, payload);
    self.postMessage({ type: 'result', data: result }, [result.bytes.buffer]);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Video processing failed.';
    self.postMessage({ type: 'error', message });
  }
}

self.addEventListener('message', (event: MessageEvent<VideoWorkerRequest>) => {
  void handleWorkerMessage(event);
});
