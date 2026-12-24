<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  toExactArrayBuffer,
  type DiagnosticsInput,
} from '@suite/core';
import {
  ActionExportBar,
  FileDropzone,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteToast,
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToolSession,
  type ShortcutDefinition,
} from '@suite/ui';
import DiagnosticsBanner from '@suite/ui/diagnostics';
import GifInspector, { type FrameGrabScope, type GifWorkbenchMode } from './GifInspector.vue';
import GifStage, { type GifOutputPreview, type StillOutputPreview } from './GifStage.vue';
import { createGifEncoderRunner, GifEncodeError } from './gif-runner.ts';
import {
  buildEvenlySpacedTimestamps,
  buildFrameFilename,
  buildFrameSchedule,
  buildFramesZipFilename,
  buildGifOutputFilename,
  computeGifOutputDimensions,
  formatTimestamp,
  type GifFps,
  type GifPaletteSize,
  type GifPlaybackSpeed,
  type GifTargetWidth,
  type StillFrameFormat,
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
  type VideoMetadata,
} from './video-frames.ts';

const { loadMetadata = loadVideoMetadata } = defineProps<{
  loadMetadata?: (
    video: HTMLVideoElement,
    objectUrl: string,
    signal?: AbortSignal,
  ) => Promise<VideoMetadata>;
}>();

const session = useToolSession();
const device = detectDeviceProfile();
const gifRunner = createGifEncoderRunner();

// Source video state
const videoFile = shallowRef<File | null>(null);
const videoUrl = ref('');
const videoMeta = ref<VideoMetadata | null>(null);
const videoElementRef = shallowRef<HTMLVideoElement | null>(null);
const stageRef = shallowRef<InstanceType<typeof GifStage> | null>(null);

// Playback & trim state
const currentTime = ref(0);
const isPlaying = ref(false);
const trimStart = ref(0);
const trimEnd = ref(0);
const loopPreview = ref(true);

// Mode & inspector settings
const mode = ref<GifWorkbenchMode>('gif');
const targetWidth = ref<GifTargetWidth>(device.isMobile ? 480 : 640);
const fps = ref<GifFps>(10);
const paletteSize = ref<GifPaletteSize>(256);
const speed = ref<GifPlaybackSpeed>(1);
const loopForever = ref(true);

const frameScope = ref<FrameGrabScope>('single');
const frameFormat = ref<StillFrameFormat>('png');
const jpegQuality = ref(90);
const multiFrameCount = ref(5);

// Processing, guardrails, & UI feedback
const busy = ref(false);
const statusLabel = ref('Processing locally…');
const progressPct = ref<number | null>(null);
const overrideAccepted = ref(false);
const mobileInspectorOpen = ref(false);
const shortcutsOpen = ref(false);
const toastMessage = ref('');
const toastTone = ref<'default' | 'success' | 'warning' | 'danger'>('default');
const errorBanner = ref<DiagnosticsInput | null>(null);

// Output artifacts
const gifOutput = ref<GifOutputPreview | null>(null);
const gifShareFile = shallowRef<File | null>(null);
const stillOutputs = ref<StillOutputPreview[]>([]);
const stillShareFile = shallowRef<File | null>(null);
const lastSingleStillBlob = shallowRef<Blob | null>(null);

let activeAbortController: AbortController | null = null;
let offscreenVideoEl: HTMLVideoElement | null = null;

const modeOptions = [
  { value: 'gif', label: 'Animated GIF' },
  { value: 'frame', label: 'Frame Grab' },
];

const shortcuts = computed<readonly ShortcutDefinition[]>(() => [
  {
    id: 'play-pause',
    keys: 'Space',
    label: 'Play / Pause',
    match: (e) => e.code === 'Space' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      if (hasVideo.value) togglePlay();
    },
  },
  {
    id: 'trim-in',
    keys: 'I',
    label: 'Set Trim In',
    match: (e) => e.key.toLowerCase() === 'i' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      if (hasVideo.value && mode.value === 'gif') setInAtCurrent();
    },
  },
  {
    id: 'trim-out',
    keys: 'O',
    label: 'Set Trim Out',
    match: (e) => e.key.toLowerCase() === 'o' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      if (hasVideo.value && mode.value === 'gif') setOutAtCurrent();
    },
  },
  {
    id: 'step-back',
    keys: ',',
    label: 'Step −0.05s',
    match: (e) => e.key === ',' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      if (hasVideo.value) stepTime(-0.05);
    },
  },
  {
    id: 'step-forward',
    keys: '.',
    label: 'Step +0.05s',
    match: (e) => e.key === '.' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      if (hasVideo.value) stepTime(0.05);
    },
  },
  {
    id: 'grab-frame',
    keys: 'F',
    label: 'Grab current frame',
    match: (e) => e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      if (hasVideo.value && !busy.value) {
        mode.value = 'frame';
        frameScope.value = 'single';
        void grabCurrentStillFrame();
      }
    },
  },
  {
    id: 'export',
    keys: '⌘S',
    label: 'Export GIF or frame',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
    handler: () => {
      if (hasVideo.value && !busy.value) {
        void handlePrimaryExport();
      }
    },
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Cancel / close',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (busy.value) {
        cancelActiveOperation();
      } else if (shortcutsOpen.value) {
        shortcutsOpen.value = false;
      } else if (mobileInspectorOpen.value) {
        mobileInspectorOpen.value = false;
      }
    },
  },
  {
    id: 'shortcuts',
    keys: '?',
    label: 'Shortcuts',
    match: (e) => e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      if (hasVideo.value) shortcutsOpen.value = !shortcutsOpen.value;
    },
  },
]);

const hasVideo = computed(() => videoFile.value !== null && videoMeta.value !== null);

const outputDims = computed(() => {
  if (!videoMeta.value) return { width: targetWidth.value, height: targetWidth.value };
  return computeGifOutputDimensions(
    videoMeta.value.width,
    videoMeta.value.height,
    targetWidth.value,
  );
});

const frameSchedule = computed(() =>
  buildFrameSchedule({
    trimStart: trimStart.value,
    trimEnd: trimEnd.value,
    fps: fps.value,
    speed: speed.value,
  }),
);

const guardrails = computed(() => {
  if (!videoFile.value || !videoMeta.value) {
    return evaluateGuardrails({ toolId: 'gif', device });
  }
  return evaluateGuardrails({
    toolId: 'gif',
    device,
    totalBytes: videoFile.value.size,
    clipDurationSeconds: mode.value === 'gif' ? frameSchedule.value.clipDurationSeconds : 0,
    frameCount: mode.value === 'gif' ? frameSchedule.value.frameCount : 0,
  });
});

const blockedBySoftWarning = computed(
  () => guardrails.value.hasSoftWarning && !overrideAccepted.value,
);

const headerSummary = computed(() => {
  if (!videoFile.value || !videoMeta.value) return '';
  const dims = `${videoMeta.value.width}×${videoMeta.value.height}`;
  const dur = formatTimestamp(videoMeta.value.duration);
  const size = formatByteSize(videoFile.value.size);
  if (mode.value === 'gif') {
    return `${dims} · ${dur} · ${size} · ${frameSchedule.value.frameCount} frames`;
  }
  return `${dims} · ${dur} · ${size}`;
});

const primaryActionLabel = computed(() => {
  if (mode.value === 'gif') {
    return 'Export GIF (.gif)';
  }
  if (frameScope.value === 'multi') {
    return `Extract ${multiFrameCount.value} Frames (.zip)`;
  }
  return frameFormat.value === 'jpeg' ? 'Grab Frame (.jpg)' : 'Grab Frame (.png)';
});

const activeShareFile = computed<File | null>(() =>
  mode.value === 'gif' ? gifShareFile.value : stillShareFile.value,
);

const canCopyStillPng = computed(
  () =>
    mode.value === 'frame' &&
    frameScope.value === 'single' &&
    frameFormat.value === 'png' &&
    lastSingleStillBlob.value !== null &&
    typeof ClipboardItem !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function',
);

// Mark previously encoded GIF stale whenever trim or GIF encoding parameters change
watch([trimStart, trimEnd, targetWidth, fps, paletteSize, speed, loopForever], () => {
  if (gifOutput.value && !gifOutput.value.stale) {
    gifOutput.value = { ...gifOutput.value, stale: true };
  }
});

function showToast(
  message: string,
  tone: 'default' | 'success' | 'warning' | 'danger' = 'default',
): void {
  toastMessage.value = message;
  toastTone.value = tone;
}

function triggerDownload(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
}

function clearGifOutput(): void {
  if (gifOutput.value) {
    session.urls.revoke(gifOutput.value.url);
    gifOutput.value = null;
  }
  gifShareFile.value = null;
}

function clearStillOutputs(): void {
  for (const item of stillOutputs.value) {
    session.urls.revoke(item.url);
  }
  stillOutputs.value = [];
  stillShareFile.value = null;
  lastSingleStillBlob.value = null;
}

function releaseOffscreenVideo(): void {
  if (offscreenVideoEl) {
    releaseVideoElement(offscreenVideoEl);
    offscreenVideoEl = null;
  }
}

function cancelActiveOperation(): void {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
  gifRunner.cancel();
  releaseOffscreenVideo();
  busy.value = false;
  progressPct.value = null;
}

function cleanupAllState(): void {
  cancelActiveOperation();
  releaseVideoElement(videoElementRef.value);
  videoElementRef.value = null;
  clearGifOutput();
  clearStillOutputs();
  if (videoUrl.value) {
    session.urls.revoke(videoUrl.value);
    videoUrl.value = '';
  }
  videoFile.value = null;
  videoMeta.value = null;
  currentTime.value = 0;
  isPlaying.value = false;
  trimStart.value = 0;
  trimEnd.value = 0;
  overrideAccepted.value = false;
  mobileInspectorOpen.value = false;
  errorBanner.value = null;
  session.markClean();
}

session.onCleanup(() => {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
  gifRunner.dispose();
  releaseOffscreenVideo();
  releaseVideoElement(videoElementRef.value);
  videoElementRef.value = null;
});

async function handleFiles(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;

  cleanupAllState();
  errorBanner.value = null;

  const objectUrl = session.urls.create(file);
  const probeVideo = document.createElement('video');
  const controller = new AbortController();
  activeAbortController = controller;
  busy.value = true;
  statusLabel.value = 'Inspecting video metadata locally…';
  progressPct.value = null;

  try {
    const meta = await loadMetadata(probeVideo, objectUrl, controller.signal);
    videoFile.value = file;
    videoUrl.value = objectUrl;
    videoMeta.value = meta;
    currentTime.value = 0;
    trimStart.value = 0;
    trimEnd.value = Number(meta.duration.toFixed(1));
    if (trimEnd.value <= 0) {
      trimEnd.value = meta.duration;
    }
    session.markDirty();
  } catch (error: unknown) {
    session.urls.revoke(objectUrl);
    if (error instanceof VideoFrameError && error.code === 'CANCELLED') {
      return;
    }
    const message =
      error instanceof Error
        ? error.message
        : 'Could not read this video file. Your browser may not support its codec.';
    errorBanner.value = {
      toolId: 'gif',
      errorCode: error instanceof VideoFrameError ? error.code : 'UNSUPPORTED_VIDEO',
      message,
      fileMime: file.type || 'video/unknown',
      fileSizeBytes: file.size,
    };
  } finally {
    releaseVideoElement(probeVideo);
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
    busy.value = false;
    progressPct.value = null;
  }
}

function handleModeChange(val: string): void {
  if (val === 'gif' || val === 'frame') {
    mode.value = val;
    stageRef.value?.showSourcePreview();
  }
}

function handleVideoMounted(video: HTMLVideoElement | null): void {
  videoElementRef.value = video;
  if (video && currentTime.value > 0) {
    try {
      video.currentTime = currentTime.value;
    } catch {
      // Ignore pre-metadata seek errors.
    }
  }
}

function handleTimeUpdate(timeSeconds: number): void {
  currentTime.value = timeSeconds;
  const video = videoElementRef.value;
  if (!video || !isPlaying.value) return;

  if (loopPreview.value && trimEnd.value > trimStart.value && timeSeconds >= trimEnd.value) {
    video.currentTime = trimStart.value;
  }
}

function togglePlay(): void {
  const video = videoElementRef.value;
  if (!video || busy.value) return;
  if (video.paused) {
    if (
      loopPreview.value &&
      trimEnd.value > trimStart.value &&
      (video.currentTime < trimStart.value || video.currentTime >= trimEnd.value)
    ) {
      video.currentTime = trimStart.value;
    }
    void video.play().catch(() => {
      // Ignore autoplay rejections when user interaction is synthetic.
    });
  } else {
    video.pause();
  }
}

function seekPreview(timeSeconds: number): void {
  if (!videoMeta.value) return;
  const clamped = Math.max(0, Math.min(videoMeta.value.duration, timeSeconds));
  currentTime.value = clamped;
  const video = videoElementRef.value;
  if (video) {
    video.pause();
    video.currentTime = clamped;
  }
}

function stepTime(deltaSeconds: number): void {
  seekPreview(currentTime.value + deltaSeconds);
}

function updateTrimStart(val: number): void {
  if (!videoMeta.value) return;
  const clamped = Math.max(0, Math.min(videoMeta.value.duration, val));
  trimStart.value = Number(clamped.toFixed(1));
  if (trimStart.value > trimEnd.value) {
    trimEnd.value = trimStart.value;
  }
  seekPreview(trimStart.value);
}

function updateTrimEnd(val: number): void {
  if (!videoMeta.value) return;
  const clamped = Math.max(0, Math.min(videoMeta.value.duration, val));
  trimEnd.value = Number(clamped.toFixed(1));
  if (trimEnd.value < trimStart.value) {
    trimStart.value = trimEnd.value;
  }
}

function setInAtCurrent(): void {
  updateTrimStart(currentTime.value);
  showToast(`Trim start set to ${formatTimestamp(trimStart.value)}`);
}

function setOutAtCurrent(): void {
  updateTrimEnd(currentTime.value);
  showToast(`Trim end set to ${formatTimestamp(trimEnd.value)}`);
}

async function prepareExtractionVideo(signal: AbortSignal): Promise<HTMLVideoElement> {
  releaseOffscreenVideo();
  const offscreen = document.createElement('video');
  offscreenVideoEl = offscreen;
  await loadMetadata(offscreen, videoUrl.value, signal);
  return offscreen;
}

async function exportGif(): Promise<void> {
  if (!videoFile.value || !videoMeta.value || busy.value) return;
  if (blockedBySoftWarning.value) return;

  // If already encoded with current settings, trigger instant 1-click download
  if (gifOutput.value && !gifOutput.value.stale) {
    triggerDownload(gifOutput.value.url, gifOutput.value.filename);
    showToast(`Downloaded ${gifOutput.value.filename}`, 'success');
    return;
  }

  errorBanner.value = null;
  videoElementRef.value?.pause();
  const controller = new AbortController();
  activeAbortController = controller;
  busy.value = true;
  statusLabel.value = 'Sampling video frames locally…';
  progressPct.value = 0;

  try {
    const schedule = frameSchedule.value;
    const { width, height } = outputDims.value;
    const extractionVideo = await prepareExtractionVideo(controller.signal);

    const rgbaFrames = await sampleVideoFramesRgba(
      extractionVideo,
      schedule.timestamps,
      width,
      height,
      {
        signal: controller.signal,
        onProgress: (pct) => {
          progressPct.value = Math.round(pct * 0.45);
        },
      },
    );

    releaseOffscreenVideo();

    if (controller.signal.aborted) {
      throw new GifEncodeError('CANCELLED', 'GIF encoding cancelled.');
    }

    statusLabel.value = 'Quantizing palette & encoding GIF in Worker…';
    const gifBytes = await gifRunner.encode(
      {
        width,
        height,
        frames: rgbaFrames,
        delayMs: schedule.delayMs,
        maxColors: paletteSize.value,
        loop: loopForever.value,
      },
      {
        onProgress: (pct) => {
          progressPct.value = Math.min(100, 45 + Math.round(pct * 0.55));
        },
      },
    );

    const filename = buildGifOutputFilename(videoFile.value.name);
    const gifBlob = new Blob([toExactArrayBuffer(gifBytes)], { type: 'image/gif' });

    clearGifOutput();
    const outUrl = session.urls.create(gifBlob);
    gifOutput.value = {
      url: outUrl,
      filename,
      bytes: gifBytes.byteLength,
      width,
      height,
      frameCount: schedule.frameCount,
      stale: false,
    };
    gifShareFile.value = new File([gifBlob], filename, { type: 'image/gif' });

    await nextTick();
    stageRef.value?.showResultPreview();
    triggerDownload(outUrl, filename);
    showToast(`Exported ${filename} (${formatByteSize(gifBytes.byteLength)})`, 'success');
  } catch (error: unknown) {
    if (
      (error instanceof GifEncodeError && error.code === 'CANCELLED') ||
      (error instanceof VideoFrameError && error.code === 'CANCELLED')
    ) {
      showToast('GIF encoding cancelled');
      return;
    }
    const message = error instanceof Error ? error.message : 'Failed to encode animated GIF.';
    errorBanner.value = {
      toolId: 'gif',
      errorCode: error instanceof GifEncodeError ? error.code : 'ENCODE_FAILED',
      message,
      fileMime: videoFile.value.type || 'video/unknown',
      fileSizeBytes: videoFile.value.size,
    };
  } finally {
    releaseOffscreenVideo();
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
    busy.value = false;
    progressPct.value = null;
  }
}

async function grabCurrentStillFrame(): Promise<void> {
  if (!videoFile.value || !videoMeta.value || busy.value) return;
  errorBanner.value = null;
  videoElementRef.value?.pause();

  const controller = new AbortController();
  activeAbortController = controller;
  busy.value = true;
  statusLabel.value = 'Capturing EXIF-free still frame…';
  progressPct.value = null;

  try {
    const captureTime = currentTime.value;
    let sourceVideo: HTMLVideoElement;
    let usingOffscreen = false;

    if (videoElementRef.value && videoElementRef.value.readyState >= 2) {
      sourceVideo = videoElementRef.value;
    } else {
      sourceVideo = await prepareExtractionVideo(controller.signal);
      usingOffscreen = true;
      await seekVideoToTime(sourceVideo, captureTime, controller.signal);
    }

    const still = await captureStillFrame(sourceVideo, {
      format: frameFormat.value,
      quality: jpegQuality.value,
      isMobile: device.isMobile,
    });

    if (usingOffscreen) {
      releaseOffscreenVideo();
    }

    const filename = buildFrameFilename(videoFile.value.name, captureTime, frameFormat.value);
    clearStillOutputs();
    const outUrl = session.urls.create(still.blob);
    stillOutputs.value = [
      {
        url: outUrl,
        filename,
        bytes: still.bytes.byteLength,
        width: still.width,
        height: still.height,
        timestampSeconds: captureTime,
        mime: still.mime,
      },
    ];
    lastSingleStillBlob.value = still.blob;
    stillShareFile.value = new File([still.blob], filename, { type: still.mime });

    await nextTick();
    stageRef.value?.showResultPreview();
    triggerDownload(outUrl, filename);
    showToast(`Saved ${filename} (${formatByteSize(still.bytes.byteLength)})`, 'success');
  } catch (error: unknown) {
    if (error instanceof VideoFrameError && error.code === 'CANCELLED') {
      showToast('Frame capture cancelled');
      return;
    }
    const message = error instanceof Error ? error.message : 'Could not capture still frame.';
    errorBanner.value = {
      toolId: 'gif',
      errorCode: error instanceof VideoFrameError ? error.code : 'CAPTURE_FAILED',
      message,
      fileMime: videoFile.value.type || 'video/unknown',
      fileSizeBytes: videoFile.value.size,
    };
  } finally {
    releaseOffscreenVideo();
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
    busy.value = false;
    progressPct.value = null;
  }
}

async function extractMultipleFrames(): Promise<void> {
  if (!videoFile.value || !videoMeta.value || busy.value) return;
  errorBanner.value = null;
  videoElementRef.value?.pause();

  const controller = new AbortController();
  activeAbortController = controller;
  busy.value = true;
  statusLabel.value = 'Extracting EXIF-free still frames…';
  progressPct.value = 0;

  try {
    const timestamps = buildEvenlySpacedTimestamps(
      trimStart.value,
      trimEnd.value,
      multiFrameCount.value,
    );
    const extractionVideo = await prepareExtractionVideo(controller.signal);

    const extracted = await extractMultiStillFrames(extractionVideo, timestamps, {
      format: frameFormat.value,
      quality: jpegQuality.value,
      originalFilename: videoFile.value.name,
      isMobile: device.isMobile,
      signal: controller.signal,
      onProgress: (pct) => {
        progressPct.value = Math.round(pct * 0.9);
      },
    });

    releaseOffscreenVideo();

    statusLabel.value = 'Bundling frames ZIP archive…';
    const zipBlob = await buildStillFramesZip(extracted);
    const zipName = buildFramesZipFilename(videoFile.value.name);
    progressPct.value = 100;

    clearStillOutputs();
    stillOutputs.value = extracted.map((item) => ({
      url: session.urls.create(item.blob),
      filename: item.filename,
      bytes: item.bytes.byteLength,
      width: item.width,
      height: item.height,
      timestampSeconds: item.timestampSeconds,
      mime: item.mime,
    }));
    stillShareFile.value = new File([zipBlob], zipName, { type: 'application/zip' });

    const zipUrl = session.urls.create(zipBlob);
    triggerDownload(zipUrl, zipName);
    await nextTick();
    stageRef.value?.showResultPreview();
    showToast(`Exported ${extracted.length} frames (${formatByteSize(zipBlob.size)})`, 'success');
  } catch (error: unknown) {
    if (error instanceof VideoFrameError && error.code === 'CANCELLED') {
      showToast('Frame extraction cancelled');
      return;
    }
    const message = error instanceof Error ? error.message : 'Could not extract video frames.';
    errorBanner.value = {
      toolId: 'gif',
      errorCode: error instanceof VideoFrameError ? error.code : 'CAPTURE_FAILED',
      message,
      fileMime: videoFile.value.type || 'video/unknown',
      fileSizeBytes: videoFile.value.size,
    };
  } finally {
    releaseOffscreenVideo();
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
    busy.value = false;
    progressPct.value = null;
  }
}

async function handlePrimaryExport(): Promise<void> {
  if (mode.value === 'gif') {
    await exportGif();
    return;
  }
  if (frameScope.value === 'multi') {
    await extractMultipleFrames();
    return;
  }
  await grabCurrentStillFrame();
}

async function copyStillPngToClipboard(): Promise<void> {
  if (!lastSingleStillBlob.value || !canCopyStillPng.value) return;
  try {
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': lastSingleStillBlob.value }),
    ]);
    showToast('Copied PNG frame to clipboard', 'success');
  } catch {
    showToast('Clipboard image copy unavailable in this browser', 'warning');
  }
}

function handleDownloadIndividualStill(item: StillOutputPreview): void {
  triggerDownload(item.url, item.filename);
  showToast(`Saved ${item.filename}`, 'success');
}

function handleWipe(): void {
  cleanupAllState();
  showToast('Wiped video and cleared memory');
}

useKeyboardShortcuts(() => shortcuts.value);
</script>

<template>
  <section class="flex flex-1 flex-col">
    <!-- Stage 1: Idle Intake -->
    <div
      v-if="!hasVideo"
      class="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center gap-4 py-8"
    >
      <header class="text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">Video to GIF &amp; Frames</h1>
        <p class="mt-1.5 text-sm text-ink-secondary">
          Trim local clips into palette-optimized GIFs or grab EXIF-free PNG/JPEG still frames.
        </p>
      </header>

      <FileDropzone
        title="Drop a video clip here"
        description="Or pick a browser-playable video from your device"
        formats="MP4 · MOV · WEBM"
        accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
        button-label="Choose video"
        :disabled="busy"
        @files="handleFiles"
      />

      <ProcessingGuardrailStrip
        :active="busy"
        :status-label
        :progress="progressPct"
        @cancel="cancelActiveOperation"
      />

      <DiagnosticsBanner
        v-if="errorBanner"
        :input="errorBanner"
        variant="error"
        heading="Could not open video"
        @dismiss="errorBanner = null"
      />
    </div>

    <!-- Stage 2: Active Workbench -->
    <div v-else class="flex flex-1 flex-col gap-3">
      <!-- Slim 1-row header -->
      <header
        class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5"
      >
        <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <h1 class="text-sm font-medium text-ink">Video to GIF &amp; Frames</h1>
          <span class="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />
          <p class="font-mono text-xs text-ink-secondary tabular-nums">
            {{ headerSummary }}
          </p>
        </div>

        <div class="flex items-center gap-2">
          <SegmentedControl
            :model-value="mode"
            :options="modeOptions"
            label="Export mode"
            compact
            @update:model-value="handleModeChange"
          />

          <SuiteButton
            variant="outline"
            compact
            class="md:hidden"
            @click="mobileInspectorOpen = true"
          >
            Settings
          </SuiteButton>

          <ShortcutsPopover
            :open="shortcutsOpen"
            :shortcuts
            @toggle="shortcutsOpen = !shortcutsOpen"
            @close="shortcutsOpen = false"
          />
        </div>
      </header>

      <ProcessingGuardrailStrip
        :active="busy"
        :status-label
        :progress="progressPct"
        :warnings="guardrails.softWarnings"
        :can-proceed-with-override="guardrails.canProceedWithOverride"
        :override-accepted
        @cancel="cancelActiveOperation"
        @override="overrideAccepted = true"
      />

      <DiagnosticsBanner
        v-if="errorBanner"
        :input="errorBanner"
        variant="error"
        heading="Export error"
        @dismiss="errorBanner = null"
      />

      <!-- Main Stage + Collapsible Inspector -->
      <div class="flex min-h-0 flex-1 flex-col gap-3 md:flex-row md:items-start">
        <GifStage
          ref="stageRef"
          :video-url
          :duration="videoMeta?.duration ?? 0"
          :current-time
          :is-playing
          :mode
          :trim-start
          :trim-end
          :loop-preview
          :gif-output
          :still-outputs
          :busy
          @toggle-play="togglePlay"
          @step-time="stepTime"
          @seek-to="seekPreview"
          @update:trim-start="updateTrimStart"
          @update:trim-end="updateTrimEnd"
          @update:loop-preview="(val) => (loopPreview = val)"
          @set-in-at-current="setInAtCurrent"
          @set-out-at-current="setOutAtCurrent"
          @video-mounted="handleVideoMounted"
          @time-update="handleTimeUpdate"
          @play-state-change="(playing) => (isPlaying = playing)"
          @download-still="handleDownloadIndividualStill"
        />

        <InspectorPanel
          :title="mode === 'gif' ? 'GIF settings' : 'Frame settings'"
          collapsible
          :mobile-open="mobileInspectorOpen"
          @update:mobile-open="(open) => (mobileInspectorOpen = open)"
        >
          <GifInspector
            :mode
            :target-width
            :fps
            :palette-size
            :speed
            :loop-forever
            :output-width="outputDims.width"
            :output-height="outputDims.height"
            :estimated-frames="frameSchedule.frameCount"
            :output-duration-seconds="frameSchedule.outputDurationSeconds"
            :frame-scope
            :frame-format
            :jpeg-quality
            :multi-frame-count
            :disabled="busy"
            @update:target-width="(val) => (targetWidth = val)"
            @update:fps="(val) => (fps = val)"
            @update:palette-size="(val) => (paletteSize = val)"
            @update:speed="(val) => (speed = val)"
            @update:loop-forever="(val) => (loopForever = val)"
            @update:frame-scope="(val) => (frameScope = val)"
            @update:frame-format="(val) => (frameFormat = val)"
            @update:jpeg-quality="(val) => (jpegQuality = val)"
            @update:multi-frame-count="(val) => (multiFrameCount = val)"
          />
        </InspectorPanel>
      </div>

      <!-- Pinned Action & Export Bar -->
      <div
        class="sticky bottom-0 z-20 -mx-4 border-t border-border bg-surface/95 px-4 py-2.5 backdrop-blur-xs md:static md:mx-0 md:rounded-lg md:border md:px-3"
      >
        <ActionExportBar
          :share-file="activeShareFile"
          clear-label="Wipe"
          :disabled="busy"
          @clear="handleWipe"
        >
          <SuiteButton
            variant="primary"
            :disabled="busy || blockedBySoftWarning"
            shortcut="⌘S"
            @click="handlePrimaryExport"
          >
            {{ primaryActionLabel }}
          </SuiteButton>

          <SuiteButton
            v-if="canCopyStillPng"
            variant="outline"
            :disabled="busy"
            @click="copyStillPngToClipboard"
          >
            Copy PNG
          </SuiteButton>
        </ActionExportBar>
      </div>
    </div>

    <SuiteToast :message="toastMessage" :tone="toastTone" @dismiss="toastMessage = ''" />
  </section>
</template>
