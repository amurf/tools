import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import {
  BufferTarget,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
} from '../../packages/tools/tool-video/node_modules/mediabunny/dist/modules/src/index.js';

export interface PlayableVideoFixture {
  readonly buffer: Buffer;
  readonly mimeType: string;
  readonly name: string;
}

const HELPERS_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = resolve(HELPERS_DIR, '..', 'fixtures');

/**
 * Selects a deterministic 160x120 (~0.8s) pre-encoded video fixture (H.264 MP4 or VP8 WebM)
 * that the active browser's <video> element decodes cleanly — works on Chromium, macOS WebKit,
 * and Linux CI WebKit without requiring MediaRecorder or WebCodecs VideoEncoder.
 */
export async function makePlayableVideoFixture(page: Page): Promise<PlayableVideoFixture> {
  const candidates: readonly {
    readonly filePath: string;
    readonly mimeType: string;
    readonly name: string;
  }[] = [
    {
      filePath: resolve(FIXTURES_DIR, 'clip-160x120.mp4'),
      mimeType: 'video/mp4',
      name: 'synthetic-clip.mp4',
    },
    {
      filePath: resolve(FIXTURES_DIR, 'clip-160x120.webm'),
      mimeType: 'video/webm',
      name: 'synthetic-clip.webm',
    },
  ];

  for (const candidate of candidates) {
    const buffer = readFileSync(candidate.filePath);
    const bytes = Array.from(buffer);
    const playable = await page.evaluate(
      async ({ data, mimeType }) => {
        const blob = new Blob([new Uint8Array(data)], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.preload = 'auto';
        video.className = 'sr-only';
        document.body.appendChild(video);

        try {
          return await new Promise<boolean>((resolveProbe) => {
            let settled = false;
            const finish = (ok: boolean): void => {
              if (settled) return;
              settled = true;
              window.clearTimeout(timer);
              video.removeEventListener('loadeddata', onReady);
              video.removeEventListener('error', onFail);
              resolveProbe(ok);
            };
            const onReady = (): void => {
              finish(
                video.readyState >= 2 &&
                  video.videoWidth > 0 &&
                  video.videoHeight > 0 &&
                  Number.isFinite(video.duration) &&
                  video.duration > 0,
              );
            };
            const onFail = (): void => finish(false);
            const timer = window.setTimeout(() => finish(false), 3000);

            video.addEventListener('loadeddata', onReady);
            video.addEventListener('error', onFail);
            video.src = url;
            video.load();
          });
        } finally {
          video.pause();
          video.removeAttribute('src');
          video.load();
          video.remove();
          URL.revokeObjectURL(url);
        }
      },
      { data: bytes, mimeType: candidate.mimeType },
    );

    if (playable) {
      return {
        buffer,
        mimeType: candidate.mimeType,
        name: candidate.name,
      };
    }
  }

  throw new Error('Browser could not decode either the H.264 MP4 or VP8 WebM test video fixture.');
}

interface EncodedChunkPayload {
  readonly data: number[];
  readonly type: 'key' | 'delta';
  readonly timestampUs: number;
  readonly durationUs: number;
}

interface BrowserEncodedClip {
  readonly codec: 'avc' | 'vp9';
  readonly codecString: string;
  readonly width: number;
  readonly height: number;
  readonly description: number[] | null;
  readonly chunks: readonly EncodedChunkPayload[];
}

export interface BrowserWebCodecsProbe {
  readonly supported: boolean;
  readonly codec: 'avc' | 'vp9' | null;
  readonly codecString: string | null;
}

/**
 * Probes whether the active Playwright browser supports WebCodecs VideoDecoder + VideoEncoder.
 */
export async function probeBrowserWebCodecs(page: Page): Promise<BrowserWebCodecsProbe> {
  return page.evaluate(async () => {
    if (typeof VideoDecoder !== 'function' || typeof VideoEncoder !== 'function') {
      return { supported: false, codec: null, codecString: null };
    }
    const candidates: readonly { codec: 'avc' | 'vp9'; codecString: string }[] = [
      { codec: 'avc', codecString: 'avc1.42001f' },
      { codec: 'avc', codecString: 'avc1.4d001f' },
      { codec: 'vp9', codecString: 'vp09.00.10.08' },
    ];
    for (const candidate of candidates) {
      for (const hardwareAcceleration of ['no-preference', 'prefer-software'] as const) {
        try {
          const check = await VideoEncoder.isConfigSupported({
            codec: candidate.codecString,
            width: 320,
            height: 180,
            bitrate: 1_500_000,
            framerate: 15,
            hardwareAcceleration,
          });
          if (check.supported) {
            return {
              supported: true,
              codec: candidate.codec,
              codecString: candidate.codecString,
            };
          }
        } catch {
          // Try next candidate
        }
      }
    }
    return { supported: false, codec: null, codecString: null };
  });
}

/**
 * Generates a real, playable synthetic 2-second MP4 fixture (320x180, 15fps)
 * encoded by the browser's own WebCodecs VideoEncoder and muxed with Mediabunny,
 * including synthetic private metadata tags to verify metadata stripping on export.
 */
export async function makeSyntheticMp4Fixture(
  page: Page,
  probe: BrowserWebCodecsProbe,
): Promise<Buffer> {
  if (!probe.supported || !probe.codec || !probe.codecString) {
    throw new Error('Cannot synthesize MP4 fixture without WebCodecs VideoEncoder support.');
  }

  const clip: BrowserEncodedClip = await page.evaluate(
    async ({ codec, codecString }) => {
      const width = 320;
      const height = 180;
      const fps = 15;
      const totalFrames = 30; // 2.0 seconds
      const frameDurationUs = Math.round(1_000_000 / fps);

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not acquire 2D canvas context');

      const chunks: EncodedChunkPayload[] = [];
      let description: number[] | null = null;
      const encodeErrors: Error[] = [];

      const encoder = new VideoEncoder({
        output: (chunk, metadata) => {
          const buf = new Uint8Array(chunk.byteLength);
          chunk.copyTo(buf);
          if (!description && metadata?.decoderConfig?.description) {
            const desc = metadata.decoderConfig.description;
            const descBytes = ArrayBuffer.isView(desc)
              ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength)
              : new Uint8Array(desc);
            description = Array.from(descBytes);
          }
          chunks.push({
            data: Array.from(buf),
            type: chunk.type === 'key' ? 'key' : 'delta',
            timestampUs: chunk.timestamp,
            durationUs: chunk.duration ?? frameDurationUs,
          });
        },
        error: (err) => {
          encodeErrors.push(err instanceof Error ? err : new Error(String(err)));
        },
      });

      encoder.configure({
        codec: codecString,
        width,
        height,
        bitrate: 2_500_000,
        framerate: fps,
      });

      for (let i = 0; i < totalFrames; i += 1) {
        // Draw high-detail synthetic moving bars so high bitrate produces a visibly larger source MP4
        ctx.fillStyle = '#18181b';
        ctx.fillRect(0, 0, width, height);
        for (let strip = 0; strip < 12; strip += 1) {
          const hue = (i * 17 + strip * 31) % 360;
          ctx.fillStyle = `hsl(${hue}, 70%, 50%)`;
          ctx.fillRect(((i * 9 + strip * 27) % width) - 10, strip * 15, 42, 13);
        }
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 24px sans-serif';
        ctx.fillText(`FRAME ${String(i).padStart(2, '0')}`, 24, 96);

        const frame = new VideoFrame(canvas, {
          timestamp: i * frameDurationUs,
          duration: frameDurationUs,
        });
        encoder.encode(frame, { keyFrame: i % 15 === 0 });
        frame.close();
      }

      await encoder.flush();
      encoder.close();
      canvas.width = 0;
      canvas.height = 0;

      const firstError = encodeErrors[0];
      if (firstError) {
        throw firstError;
      }

      return {
        codec,
        codecString,
        width,
        height,
        description,
        chunks,
      };
    },
    { codec: probe.codec, codecString: probe.codecString },
  );

  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target,
  });

  output.setMetadataTags({
    title: 'Private Family Clip',
    comment: 'GPS:+37.7749-122.4194 Device:TestPhone',
  });

  const videoSource = new EncodedVideoPacketSource(clip.codec);
  output.addVideoTrack(videoSource, { frameRate: 15 });
  await output.start();

  const decoderConfig: VideoDecoderConfig = {
    codec: clip.codecString,
    codedWidth: clip.width,
    codedHeight: clip.height,
    ...(clip.description ? { description: new Uint8Array(clip.description) } : {}),
  };

  for (let i = 0; i < clip.chunks.length; i += 1) {
    const chunk = clip.chunks[i];
    if (!chunk) continue;
    const packet = new EncodedPacket(
      new Uint8Array(chunk.data),
      chunk.type,
      chunk.timestampUs / 1_000_000,
      chunk.durationUs / 1_000_000,
    );
    await videoSource.add(packet, i === 0 ? { decoderConfig } : undefined);
  }

  videoSource.close();
  await output.finalize();

  if (!target.buffer || target.buffer.byteLength === 0) {
    throw new Error('Failed to mux synthetic MP4 fixture.');
  }

  return Buffer.from(target.buffer);
}
