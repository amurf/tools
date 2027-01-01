import { computed, nextTick, ref, shallowRef, watch, type ShallowRef } from 'vue';
import {
  BYTES_PER_MB,
  clampNumber,
  detectDeviceProfile,
  formatByteSize,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailPolicy,
} from '@tools/core';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  plainKeyShortcut,
  useKeyboardShortcuts,
  useWorkbenchBase,
  type ShortcutDefinition,
} from '@tools/ui';
import { createGifEncoderRunner, GifEncodeError } from './gif-encoder.ts';
import * as scheduleMod from './gif-schedule.ts';
import type {
  GifFps,
  GifPaletteSize,
  GifPlaybackSpeed,
  GifTargetWidth,
  StillFrameFormat,
} from './gif-schedule.ts';
import {
  buildStillFramesZip,
  captureStillFrame,
  extractMultiStillFrames,
  loadVideoMetadata,
  releaseVideoElement,
  sampleVideoFramesRgba,
  seekVideoToTime,
  VideoFrameError,
  type StillFrameCapture,
  type VideoMetadata,
} from './video-frames.ts';

export type GifWorkbenchMode = 'gif' | 'frame';
export type FrameGrabScope = 'single' | 'multi';

export interface GifSettings {
  readonly targetWidth: GifTargetWidth;
  readonly fps: GifFps;
  readonly paletteSize: GifPaletteSize;
  readonly speed: GifPlaybackSpeed;
  readonly loopForever: boolean;
  readonly frameScope: FrameGrabScope;
  readonly frameFormat: StillFrameFormat;
  readonly jpegQuality: number;
  readonly multiFrameCount: number;
}
export interface GifOutputPreview {
  readonly url: string;
  readonly filename: string;
  readonly bytes: number;
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  readonly stale: boolean;
}
export interface StillOutputPreview {
  readonly url: string;
  readonly filename: string;
  readonly bytes: number;
  readonly width: number;
  readonly height: number;
  readonly timestampSeconds: number;
  readonly mime: 'image/png' | 'image/jpeg';
}
export interface GifStageHandle {
  showResultPreview(): void;
  showSourcePreview(): void;
}
export type VideoMetadataLoader = (
  video: HTMLVideoElement,
  objectUrl: string,
  signal?: AbortSignal,
) => Promise<VideoMetadata>;

export const GIF_MODE_OPTIONS = [
  { value: 'gif', label: 'Animated GIF' },
  { value: 'frame', label: 'Frame Grab' },
] as const;

export const GIF_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    {
      code: 'GIF_VIDEO_SIZE',
      metric: 'totalBytes',
      mobileLimit: 50 * BYTES_PER_MB,
      desktopLimit: 200 * BYTES_PER_MB,
      formatMessage: (_limit, isMobile) =>
        `Large video file (> ${isMobile ? '50 MB' : '200 MB'}) may pressure browser memory on this device.`,
    },
    {
      code: 'GIF_CLIP_DURATION',
      metric: 'clipDurationSeconds',
      mobileLimit: 10,
      desktopLimit: 20,
      formatMessage: (limit) =>
        `Trimmed clip exceeds ${limit}s; shorter clips produce much smaller GIFs and encode faster.`,
    },
    {
      code: 'GIF_FRAME_COUNT',
      metric: 'frameCount',
      mobileLimit: 120,
      desktopLimit: 250,
      formatMessage: (limit) =>
        `Clip exceeds ${limit} frames; lower FPS or trim shorter to keep GIF size and RAM safe.`,
    },
  ],
};

function createHiddenVideo(): HTMLVideoElement {
  const el = document.createElement('video');
  el.className = 'sr-only';
  el.setAttribute('aria-hidden', 'true');
  if (typeof document !== 'undefined') document.body.appendChild(el);
  return el;
}

const isCancelled = (err: unknown): boolean =>
  (err instanceof GifEncodeError || err instanceof VideoFrameError) && err.code === 'CANCELLED';

export function useGifWorkbench(
  loadMetadata: VideoMetadataLoader = loadVideoMetadata,
  stageRef: ShallowRef<GifStageHandle | null> = shallowRef<GifStageHandle | null>(null),
) {
  const device = detectDeviceProfile();
  const base = useWorkbenchBase({
    toolId: 'gif',
    guardrailPolicy: GIF_GUARDRAIL_POLICY,
    defaultStatus: 'Processing locally…',
    intake: {
      multiple: false,
      canDropFiles: () => !base.processing.value,
      onDropFiles: (files) => void handleFiles(files),
    },
  });
  const gifRunner = base.session.manageWorker(createGifEncoderRunner());

  const videoFile = shallowRef<File | null>(null);
  const videoUrl = ref('');
  const videoMeta = ref<VideoMetadata | null>(null);
  const videoEl = shallowRef<HTMLVideoElement | null>(null);
  const currentTime = ref(0);
  const isPlaying = ref(false);
  const trimStart = ref(0);
  const trimEnd = ref(0);
  const loopPreview = ref(true);
  const mode = ref<GifWorkbenchMode>('gif');
  const settings = shallowRef<GifSettings>({
    targetWidth: device.isMobile ? 480 : 640,
    fps: 10,
    paletteSize: 256,
    speed: 1,
    loopForever: true,
    frameScope: 'single',
    frameFormat: 'png',
    jpegQuality: 90,
    multiFrameCount: 5,
  });

  const gifOutput = ref<GifOutputPreview | null>(null);
  const gifShareFile = shallowRef<File | null>(null);
  const stillOutputs = ref<StillOutputPreview[]>([]);
  const stillShareFile = shallowRef<File | null>(null);
  const lastErrorFile = shallowRef<{ readonly mime: string; readonly size: number } | null>(null);
  let offscreenVideoEl: HTMLVideoElement | null = null;
  let lastFramesZipUrl = '';

  const hasVideo = computed(() => videoFile.value !== null && videoMeta.value !== null);
  const usesTrimRange = computed(
    () => mode.value === 'gif' || settings.value.frameScope === 'multi',
  );
  const outputDims = computed(() =>
    videoMeta.value
      ? scheduleMod.computeGifOutputDimensions(
          videoMeta.value.width,
          videoMeta.value.height,
          settings.value.targetWidth,
        )
      : { width: settings.value.targetWidth, height: settings.value.targetWidth },
  );
  const frameSchedule = computed(() =>
    scheduleMod.buildFrameSchedule({
      trimStart: trimStart.value,
      trimEnd: trimEnd.value,
      fps: settings.value.fps,
      speed: settings.value.speed,
    }),
  );
  const headerSummary = computed(() => {
    if (!videoFile.value || !videoMeta.value) return '';
    const head = `${videoMeta.value.width}×${videoMeta.value.height} · ${scheduleMod.formatTimestamp(videoMeta.value.duration)} · ${formatByteSize(videoFile.value.size)}`;
    return mode.value === 'gif' ? `${head} · ${frameSchedule.value.frameCount} frames` : head;
  });
  const primaryActionLabel = computed(() => {
    if (mode.value === 'gif') return 'Export GIF (.gif)';
    if (settings.value.frameScope === 'multi') {
      return `Extract ${settings.value.multiFrameCount} Frames (.zip)`;
    }
    return settings.value.frameFormat === 'jpeg' ? 'Grab Frame (.jpg)' : 'Grab Frame (.png)';
  });
  const activeShareFile = computed(() =>
    mode.value === 'gif' ? gifShareFile.value : stillShareFile.value,
  );
  const singleStillPng = computed(() =>
    mode.value === 'frame' &&
    settings.value.frameScope === 'single' &&
    settings.value.frameFormat === 'png' &&
    stillOutputs.value.length === 1
      ? stillShareFile.value
      : null,
  );
  const canCopyStillPng = computed(
    () =>
      singleStillPng.value !== null &&
      typeof ClipboardItem !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      typeof navigator.clipboard.write === 'function',
  );

  watch([videoFile, videoMeta, mode, frameSchedule], () => {
    if (!videoFile.value || !videoMeta.value) {
      base.guardrails.reset();
      return;
    }
    base.guardrails.evaluate({
      totalBytes: videoFile.value.size,
      clipDurationSeconds: mode.value === 'gif' ? frameSchedule.value.clipDurationSeconds : 0,
      frameCount: mode.value === 'gif' ? frameSchedule.value.frameCount : 0,
    });
  });

  const markGifStale = (): void => {
    if (gifOutput.value && !gifOutput.value.stale)
      gifOutput.value = { ...gifOutput.value, stale: true };
  };
  watch([trimStart, trimEnd], markGifStale);

  function patchSettings(patch: Partial<GifSettings>): void {
    settings.value = { ...settings.value, ...patch };
    if (
      patch.targetWidth !== undefined ||
      patch.fps !== undefined ||
      patch.paletteSize !== undefined ||
      patch.speed !== undefined ||
      patch.loopForever !== undefined
    ) {
      markGifStale();
    }
  }

  function clearStillOutputs(): void {
    for (const item of stillOutputs.value) base.session.urls.revoke(item.url);
    if (lastFramesZipUrl) base.session.urls.revoke(lastFramesZipUrl);
    lastFramesZipUrl = '';
    stillOutputs.value = [];
    stillShareFile.value = null;
  }

  function releaseOffscreenVideo(): void {
    if (!offscreenVideoEl) return;
    releaseVideoElement(offscreenVideoEl);
    offscreenVideoEl.remove();
    offscreenVideoEl = null;
  }

  function cancelActiveOperation(): void {
    base.requestCancel();
    gifRunner.cancel();
    releaseOffscreenVideo();
    base.processing.value = false;
    base.processingProgress.value = null;
  }

  function cleanupAllState(): void {
    cancelActiveOperation();
    releaseVideoElement(videoEl.value);
    videoEl.value = null;
    if (gifOutput.value) base.session.urls.revoke(gifOutput.value.url);
    gifOutput.value = null;
    gifShareFile.value = null;
    clearStillOutputs();
    videoUrl.value = '';
    videoFile.value = null;
    videoMeta.value = null;
    currentTime.value = 0;
    isPlaying.value = false;
    trimStart.value = 0;
    trimEnd.value = 0;
    lastErrorFile.value = null;
    base.resetBase();
  }

  base.session.onDispose(() => {
    releaseOffscreenVideo();
    releaseVideoElement(videoEl.value);
    videoEl.value = null;
  });

  const shouldLoopTrim = (): boolean =>
    usesTrimRange.value && loopPreview.value && trimEnd.value > trimStart.value;

  const toStillPreview = (
    item: StillFrameCapture,
    filename: string,
    timestampSeconds: number,
  ): StillOutputPreview => ({
    url: base.session.urls.create(item.blob),
    filename,
    bytes: item.bytes.byteLength,
    width: item.width,
    height: item.height,
    timestampSeconds,
    mime: item.mime,
  });

  async function finishExport(url: string, filename: string, msg: string): Promise<void> {
    await nextTick();
    stageRef.value?.showResultPreview();
    triggerBrowserDownload(url, filename);
    base.session.markClean();
    base.toast.show(msg, 'success');
  }

  async function runOp(
    opts: {
      readonly status: string;
      readonly progress?: number | null;
      readonly cancelToast?: string;
      readonly errMsg: string;
      readonly fallbackCode: string;
      readonly file: File;
    },
    task: (signal: AbortSignal) => Promise<void>,
  ): Promise<void> {
    base.clearError();
    videoEl.value?.pause();
    const signal = base.beginOp();
    base.processing.value = true;
    base.statusLabel.value = opts.status;
    base.processingProgress.value = opts.progress ?? null;
    try {
      await task(signal);
    } catch (err: unknown) {
      if (!base.isCurrentOp(signal)) return;
      if (isCancelled(err)) {
        if (opts.cancelToast) base.toast.show(opts.cancelToast, 'default');
        return;
      }
      lastErrorFile.value = { mime: opts.file.type || 'video/unknown', size: opts.file.size };
      base.setError(
        opts.errMsg,
        err instanceof GifEncodeError || err instanceof VideoFrameError
          ? err.code
          : opts.fallbackCode,
        true,
      );
    } finally {
      if (base.isCurrentOp(signal)) {
        releaseOffscreenVideo();
        base.processing.value = false;
        base.processingProgress.value = null;
      }
    }
  }

  async function prepareExtractionVideo(signal: AbortSignal): Promise<HTMLVideoElement> {
    releaseOffscreenVideo();
    offscreenVideoEl = createHiddenVideo();
    await loadMetadata(offscreenVideoEl, videoUrl.value, signal);
    return offscreenVideoEl;
  }

  async function handleFiles(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    cleanupAllState();
    const objectUrl = base.session.urls.create(file);
    const probeVideo = createHiddenVideo();
    try {
      await runOp(
        {
          status: 'Inspecting video metadata locally…',
          errMsg: 'Could not read this video file. Your browser may not support its codec.',
          fallbackCode: 'UNSUPPORTED_VIDEO',
          file,
        },
        async (signal) => {
          try {
            const [meta] = await Promise.all([
              loadMetadata(probeVideo, objectUrl, signal),
              import('@tools/engine-image').catch(() => undefined),
            ]);
            videoFile.value = file;
            videoUrl.value = objectUrl;
            videoMeta.value = meta;
            const roundedEnd = Math.min(meta.duration, Number(meta.duration.toFixed(1)));
            trimEnd.value = roundedEnd > 0 ? roundedEnd : meta.duration;
            base.session.markDirty();
          } catch (err) {
            base.session.urls.revoke(objectUrl);
            throw err;
          }
        },
      );
    } finally {
      releaseVideoElement(probeVideo);
      probeVideo.remove();
    }
  }

  function seekPreview(timeSeconds: number): void {
    if (!videoMeta.value) return;
    const clamped = clampNumber(timeSeconds, 0, videoMeta.value.duration);
    currentTime.value = clamped;
    if (videoEl.value) {
      videoEl.value.pause();
      videoEl.value.currentTime = clamped;
    }
  }

  function togglePlay(): void {
    const video = videoEl.value;
    if (!video || base.processing.value) return;
    if (!video.paused) {
      video.pause();
      return;
    }
    if (
      shouldLoopTrim() &&
      (video.currentTime < trimStart.value || video.currentTime >= trimEnd.value)
    ) {
      video.currentTime = trimStart.value;
    }
    void video.play().catch(() => {});
  }

  function setTrim(edge: 'start' | 'end', val: number): void {
    if (!videoMeta.value) return;
    const dur = videoMeta.value.duration;
    const next = Math.min(dur, Number(clampNumber(val, 0, dur).toFixed(1)));
    if (edge === 'start') {
      trimStart.value = next;
      if (next > trimEnd.value) trimEnd.value = next;
      seekPreview(next);
    } else {
      trimEnd.value = next;
      if (next < trimStart.value) trimStart.value = next;
    }
  }

  async function exportGif(): Promise<void> {
    const file = videoFile.value;
    if (!file || !videoMeta.value || base.processing.value || base.guardrails.isBlocked.value)
      return;
    if (gifOutput.value && !gifOutput.value.stale) {
      triggerBrowserDownload(gifOutput.value.url, gifOutput.value.filename);
      base.toast.show(`Downloaded ${gifOutput.value.filename}`, 'success');
      return;
    }
    await runOp(
      {
        status: 'Sampling video frames locally…',
        progress: 0,
        cancelToast: 'GIF encoding cancelled',
        errMsg: 'Failed to encode animated GIF.',
        fallbackCode: 'ENCODE_FAILED',
        file,
      },
      async (signal) => {
        const schedule = frameSchedule.value;
        const { width, height } = outputDims.value;
        const frames = await sampleVideoFramesRgba(
          await prepareExtractionVideo(signal),
          schedule.timestamps,
          width,
          height,
          { signal, onProgress: (pct) => (base.processingProgress.value = Math.round(pct * 0.45)) },
        );
        releaseOffscreenVideo();
        if (signal.aborted) throw new GifEncodeError('CANCELLED', 'GIF encoding cancelled.');
        base.statusLabel.value = 'Encoding GIF…';
        const bytes = await gifRunner.encode(
          {
            width,
            height,
            frames,
            delayMs: schedule.delayMs,
            maxColors: settings.value.paletteSize,
            loop: settings.value.loopForever,
          },
          {
            onProgress: (pct) =>
              (base.processingProgress.value = Math.min(100, 45 + Math.round(pct * 0.55))),
          },
        );
        const filename = scheduleMod.buildGifOutputFilename(file.name);
        const blob = new Blob([toExactArrayBuffer(bytes)], { type: 'image/gif' });
        if (gifOutput.value) base.session.urls.revoke(gifOutput.value.url);
        const url = base.session.urls.create(blob);
        gifOutput.value = {
          url,
          filename,
          bytes: bytes.byteLength,
          width,
          height,
          frameCount: schedule.frameCount,
          stale: false,
        };
        gifShareFile.value = new File([blob], filename, { type: 'image/gif' });
        await finishExport(
          url,
          filename,
          `Exported ${filename} (${formatByteSize(bytes.byteLength)})`,
        );
      },
    );
  }

  async function grabCurrentStillFrame(): Promise<void> {
    const file = videoFile.value;
    if (!file || !videoMeta.value || base.processing.value) return;
    await runOp(
      {
        status: 'Capturing EXIF-free still frame…',
        cancelToast: 'Frame capture cancelled',
        errMsg: 'Could not capture still frame.',
        fallbackCode: 'CAPTURE_FAILED',
        file,
      },
      async (signal) => {
        const ts = currentTime.value;
        const live = videoEl.value;
        const source = live && live.readyState >= 2 ? live : await prepareExtractionVideo(signal);
        if (source !== live) await seekVideoToTime(source, ts, signal);
        const still = await captureStillFrame(source, {
          format: settings.value.frameFormat,
          quality: settings.value.jpegQuality,
          isMobile: device.isMobile,
        });
        if (source !== live) releaseOffscreenVideo();
        const filename = scheduleMod.buildFrameFilename(file.name, ts, settings.value.frameFormat);
        clearStillOutputs();
        const preview = toStillPreview(still, filename, ts);
        stillOutputs.value = [preview];
        stillShareFile.value = new File([still.blob], filename, { type: still.mime });
        await finishExport(
          preview.url,
          filename,
          `Saved ${filename} (${formatByteSize(still.bytes.byteLength)})`,
        );
      },
    );
  }

  async function extractMultipleFrames(): Promise<void> {
    const file = videoFile.value;
    if (!file || !videoMeta.value || base.processing.value) return;
    await runOp(
      {
        status: 'Extracting EXIF-free still frames…',
        progress: 0,
        cancelToast: 'Frame extraction cancelled',
        errMsg: 'Could not extract video frames.',
        fallbackCode: 'CAPTURE_FAILED',
        file,
      },
      async (signal) => {
        const extracted = await extractMultiStillFrames(
          await prepareExtractionVideo(signal),
          scheduleMod.buildEvenlySpacedTimestamps(
            trimStart.value,
            trimEnd.value,
            settings.value.multiFrameCount,
          ),
          {
            format: settings.value.frameFormat,
            quality: settings.value.jpegQuality,
            originalFilename: file.name,
            isMobile: device.isMobile,
            signal,
            onProgress: (pct) => (base.processingProgress.value = Math.round(pct * 0.9)),
          },
        );
        releaseOffscreenVideo();
        base.statusLabel.value = 'Bundling frames ZIP archive…';
        const zipBlob = await buildStillFramesZip(extracted);
        const zipName = scheduleMod.buildFramesZipFilename(file.name);
        base.processingProgress.value = 100;
        clearStillOutputs();
        stillOutputs.value = extracted.map((it) =>
          toStillPreview(it, it.filename, it.timestampSeconds),
        );
        stillShareFile.value = new File([zipBlob], zipName, { type: 'application/zip' });
        lastFramesZipUrl = base.session.urls.create(zipBlob);
        await finishExport(
          lastFramesZipUrl,
          zipName,
          `Exported ${extracted.length} frames (${formatByteSize(zipBlob.size)})`,
        );
      },
    );
  }

  const handlePrimaryExport = (): Promise<void> =>
    mode.value === 'gif'
      ? exportGif()
      : settings.value.frameScope === 'multi'
        ? extractMultipleFrames()
        : grabCurrentStillFrame();

  async function copyStillPngToClipboard(): Promise<void> {
    if (!singleStillPng.value || !canCopyStillPng.value) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': singleStillPng.value })]);
      base.toast.show('Copied PNG frame to clipboard', 'success');
    } catch {
      base.toast.show('Clipboard image copy unavailable in this browser', 'warning');
    }
  }

  const shortcuts = computed<readonly ShortcutDefinition[]>(() => [
    {
      id: 'play-pause',
      keys: 'Space',
      label: 'Play / Pause',
      match: (e) => e.code === 'Space' && !e.metaKey && !e.ctrlKey && !e.altKey,
      handler: () => hasVideo.value && togglePlay(),
    },
    ...(
      [
        [
          'trim-in',
          'i',
          'Set Trim In',
          () => usesTrimRange.value && setTrim('start', currentTime.value),
        ],
        [
          'trim-out',
          'o',
          'Set Trim Out',
          () => usesTrimRange.value && setTrim('end', currentTime.value),
        ],
        ['step-back', ',', 'Step −0.05s', () => seekPreview(currentTime.value - 0.05)],
        ['step-forward', '.', 'Step +0.05s', () => seekPreview(currentTime.value + 0.05)],
        [
          'grab-frame',
          'f',
          'Grab current frame',
          () => {
            if (base.processing.value) return;
            mode.value = 'frame';
            patchSettings({ frameScope: 'single' });
            void grabCurrentStillFrame();
          },
        ],
      ] as const
    ).map(([id, key, label, fn]) => plainKeyShortcut(id, key, label, () => hasVideo.value && fn())),
    cmdKeyShortcut('export', 's', 'Export GIF or frame', () => {
      if (hasVideo.value && !base.processing.value) void handlePrimaryExport();
    }),
    escapeKeyShortcut(() => {
      if (base.processing.value) cancelActiveOperation();
      else if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
    }),
    base.shortcutsToggleDef(() => hasVideo.value),
  ]);

  useKeyboardShortcuts(() => shortcuts.value);

  return {
    ...base,
    modeOptions: GIF_MODE_OPTIONS,
    shortcuts,
    videoFile,
    videoUrl,
    videoMeta,
    currentTime,
    isPlaying,
    trimStart,
    trimEnd,
    loopPreview,
    mode,
    settings,
    gifOutput,
    stillOutputs,
    lastErrorFile,
    hasVideo,
    outputDims,
    frameSchedule,
    headerSummary,
    primaryActionLabel,
    activeShareFile,
    canCopyStillPng,
    patchSettings,
    cancelActiveOperation,
    handleFiles,
    handleModeChange: (val: string) => {
      if (val === 'gif' || val === 'frame') {
        mode.value = val;
        stageRef.value?.showSourcePreview();
      }
    },
    handleVideoMounted: (video: HTMLVideoElement | null) => {
      videoEl.value = video;
      if (video && currentTime.value > 0) {
        try {
          video.currentTime = currentTime.value;
        } catch {}
      }
    },
    handleTimeUpdate: (timeSeconds: number) => {
      currentTime.value = timeSeconds;
      if (videoEl.value && isPlaying.value && shouldLoopTrim() && timeSeconds >= trimEnd.value) {
        videoEl.value.currentTime = trimStart.value;
      }
    },
    togglePlay,
    seekPreview,
    setTrim,
    handlePrimaryExport,
    copyStillPngToClipboard,
    handleDownloadIndividualStill: (item: StillOutputPreview) => {
      triggerBrowserDownload(item.url, item.filename);
      base.toast.show(`Saved ${item.filename}`, 'success');
    },
    handleWipe: () => {
      cleanupAllState();
      base.toast.show('Reset workspace and cleared memory');
    },
  };
}
