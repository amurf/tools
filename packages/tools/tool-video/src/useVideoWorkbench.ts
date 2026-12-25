import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type Ref,
  type ShallowRef,
} from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  type GuardrailWarning,
} from '@suite/core';
import {
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import {
  VideoEngineError,
  createVideoEngine,
  type VideoEngine,
  type VideoEngineErrorCode,
  type VideoMetadata,
} from './video-engine.ts';
import {
  DEFAULT_CUSTOM_TARGET_MB,
  buildOutputFileName,
  clampTrimRange,
  computeBitratePlan,
  computeTargetDimensions,
  formatSavingsDelta,
  formatTimecode,
  type VideoResolutionPreset,
  type VideoSizePreset,
} from './video-math.ts';
import {
  WEBCODECS_UNSUPPORTED_NOTICE,
  detectWebCodecsCapabilities,
  type WebCodecsCapabilities,
} from './webcodecs-support.ts';

export interface VideoStageHandle {
  togglePlayback(): void;
  getCurrentPlayhead(): number;
  releaseMediaElement(): void;
}

export const VIDEO_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: 'Space', label: 'Play / pause preview' },
  { keys: 'I', label: 'Set trim Start (In)' },
  { keys: 'O', label: 'Set trim End (Out)' },
  { keys: 'M', label: 'Toggle mute audio' },
  { keys: '⌘/Ctrl + S', label: 'Export MP4' },
  { keys: 'Esc', label: 'Cancel / close panel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const VIDEO_PREVIEW_TOGGLE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'source', label: 'Source' },
  { value: 'output', label: 'Output' },
];

export interface VideoWorkbenchOptions {
  readonly detectCapabilities?: () => Promise<WebCodecsCapabilities>;
  readonly createEngine?: () => VideoEngine;
  readonly stageRef?: Ref<VideoStageHandle | null>;
  readonly downloadAnchorRef?: ShallowRef<HTMLAnchorElement | null>;
}

function onWindowDragOver(event: DragEvent): void {
  event.preventDefault();
}

export function useVideoWorkbench(options: VideoWorkbenchOptions = {}) {
  const detectCapabilities = options.detectCapabilities ?? detectWebCodecsCapabilities;
  const createEngine = options.createEngine ?? createVideoEngine;
  const stageRef = options.stageRef ?? ref<VideoStageHandle | null>(null);
  const downloadAnchorRef = options.downloadAnchorRef ?? shallowRef<HTMLAnchorElement | null>(null);

  const tool = getToolById('video');
  const session = useToolSession();

  const capabilitiesChecked = ref(false);
  const capabilities = ref<WebCodecsCapabilities>({
    supported: false,
    videoDecodeSupported: false,
    videoEncodeSupported: false,
    audioEncodeSupported: false,
    preferredVideoCodec: null,
    preferredAudioCodec: null,
    unsupportedReason: null,
  });

  const sourceFile = shallowRef<File | null>(null);
  const sourceUrl = ref('');
  const metadata = ref<VideoMetadata | null>(null);
  const trimStart = ref(0);
  const trimEnd = ref(0);

  const sizePreset = ref<VideoSizePreset>('discord');
  const customTargetMb = ref(String(DEFAULT_CUSTOM_TARGET_MB));
  const resolutionPreset = ref<VideoResolutionPreset>('original');
  const muteAudio = ref(false);
  const loopTrimRange = ref(true);
  const customBitrateKbpsText = ref('');

  const previewSource = ref<'source' | 'output'>('source');
  const exportedUrl = ref('');
  const exportedName = ref('');
  const exportedBytes = ref(0);
  const exportedFile = shallowRef<File | null>(null);

  const mobileInspectorOpen = ref(false);
  const showShortcuts = ref(false);
  const processing = ref(false);
  const processingProgress = ref<number | null>(null);
  const statusLabel = ref('Inspecting video…');
  const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const guardrailAccepted = ref(false);
  const errorMessage = ref('');
  const errorCode = ref<VideoEngineErrorCode | ''>('');
  const showDiagnostics = ref(false);
  const toastMessage = ref('');
  const toastTone = ref<'default' | 'success' | 'warning' | 'danger'>('success');

  const engine: VideoEngine = createEngine();
  let exportStartTimeMs = 0;

  const trimmedDuration = computed(() => Math.max(0, trimEnd.value - trimStart.value));

  const isTrimmed = computed(() => {
    if (!metadata.value) return false;
    return trimStart.value > 0.05 || metadata.value.duration - trimEnd.value > 0.05;
  });

  const outputDimensions = computed(() => {
    const meta = metadata.value;
    if (!meta) {
      return { width: 1280, height: 720, wasResized: false };
    }
    return computeTargetDimensions(meta.width, meta.height, resolutionPreset.value);
  });

  const effectiveMute = computed(() => {
    if (!metadata.value?.hasAudio) return true;
    if (!capabilities.value.audioEncodeSupported) return true;
    return muteAudio.value;
  });

  const parsedCustomTargetMb = computed(() => {
    const n = Number(customTargetMb.value);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_CUSTOM_TARGET_MB;
  });

  const parsedCustomBitrateKbps = computed<number | null>(() => {
    const trimmed = customBitrateKbpsText.value.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n > 0 ? n : null;
  });

  const bitratePlan = computed(() =>
    computeBitratePlan({
      preset: sizePreset.value,
      durationSeconds: Math.max(0.1, trimmedDuration.value),
      width: outputDimensions.value.width,
      height: outputDimensions.value.height,
      hasAudio: metadata.value?.hasAudio ?? false,
      muteAudio: effectiveMute.value,
      customTargetMb: parsedCustomTargetMb.value,
      customVideoBitrateKbps: parsedCustomBitrateKbps.value,
    }),
  );

  const headerSummary = computed(() => {
    const meta = metadata.value;
    const file = sourceFile.value;
    if (!meta || !file) return '';
    const dimText = outputDimensions.value.wasResized
      ? `${meta.width}×${meta.height} → ${outputDimensions.value.width}×${outputDimensions.value.height}`
      : `${outputDimensions.value.width}×${outputDimensions.value.height}`;
    const sizeText =
      exportedBytes.value > 0
        ? `${formatByteSize(file.size)} → ${formatByteSize(exportedBytes.value)} (${formatSavingsDelta(file.size, exportedBytes.value)})`
        : formatByteSize(file.size);
    return `${dimText} · ${formatTimecode(trimmedDuration.value)} · ${sizeText}`;
  });

  const savingsReadout = computed(() => {
    const file = sourceFile.value;
    if (!file || exportedBytes.value <= 0) return '';
    return `${formatByteSize(file.size)} → ${formatByteSize(exportedBytes.value)} · ${formatSavingsDelta(file.size, exportedBytes.value)}`;
  });

  const canExport = computed(() => {
    if (!sourceFile.value || !metadata.value || processing.value) return false;
    if (!capabilities.value.supported) return false;
    if (guardrailWarnings.value.length > 0 && !guardrailAccepted.value) return false;
    return true;
  });

  function refreshGuardrails(): void {
    const file = sourceFile.value;
    if (!file || !metadata.value) {
      guardrailWarnings.value = [];
      return;
    }
    const result = evaluateGuardrails({
      toolId: 'video',
      device: detectDeviceProfile(),
      totalBytes: file.size,
      durationSeconds: trimmedDuration.value,
    });
    guardrailWarnings.value = result.softWarnings;
  }

  function clearExportedOutput(): void {
    const oldUrl = exportedUrl.value;
    if (previewSource.value === 'output') {
      stageRef.value?.releaseMediaElement();
    }
    exportedUrl.value = '';
    exportedName.value = '';
    exportedBytes.value = 0;
    exportedFile.value = null;
    previewSource.value = 'source';
    if (oldUrl) {
      session.urls.revoke(oldUrl);
    }
  }

  function showToast(
    message: string,
    tone: 'default' | 'success' | 'warning' | 'danger' = 'success',
  ): void {
    toastTone.value = tone;
    toastMessage.value = '';
    queueMicrotask(() => {
      toastMessage.value = message;
    });
  }

  async function handleFiles(files: File[]): Promise<void> {
    const picked = files[0];
    if (!picked || !capabilities.value.supported) return;

    engine.cancel();
    stageRef.value?.releaseMediaElement();
    clearExportedOutput();
    if (sourceUrl.value) {
      session.urls.revoke(sourceUrl.value);
      sourceUrl.value = '';
    }

    errorMessage.value = '';
    errorCode.value = '';
    showDiagnostics.value = false;
    guardrailAccepted.value = false;
    processing.value = true;
    processingProgress.value = null;
    statusLabel.value = 'Inspecting video…';

    try {
      const inspected = await engine.inspectVideo(picked);
      if (inspected.duration <= 0) {
        throw new VideoEngineError('INVALID_INPUT', 'Video duration could not be determined.');
      }

      sourceFile.value = picked;
      metadata.value = inspected;
      sourceUrl.value = session.urls.create(picked);
      const range = clampTrimRange(0, inspected.duration, inspected.duration);
      trimStart.value = range.start;
      trimEnd.value = range.end;
      muteAudio.value = !inspected.hasAudio || !capabilities.value.audioEncodeSupported;
      session.markDirty();
      refreshGuardrails();
    } catch (err) {
      sourceFile.value = null;
      metadata.value = null;
      if (err instanceof VideoEngineError && err.code === 'CANCELLED') {
        return;
      }
      const code: VideoEngineErrorCode =
        err instanceof VideoEngineError ? err.code : 'INVALID_INPUT';
      errorCode.value = code;
      errorMessage.value =
        err instanceof Error ? err.message : 'Could not open this video file locally.';
      showDiagnostics.value = true;
    } finally {
      processing.value = false;
      processingProgress.value = null;
    }
  }

  function updateTrimStart(value: number): void {
    const meta = metadata.value;
    if (!meta) return;
    const clamped = clampTrimRange(value, trimEnd.value, meta.duration);
    trimStart.value = clamped.start;
    trimEnd.value = clamped.end;
    clearExportedOutput();
    refreshGuardrails();
  }

  function updateTrimEnd(value: number): void {
    const meta = metadata.value;
    if (!meta) return;
    const clamped = clampTrimRange(trimStart.value, value, meta.duration);
    trimStart.value = clamped.start;
    trimEnd.value = clamped.end;
    clearExportedOutput();
    refreshGuardrails();
  }

  function updateStatusWithEta(pct: number): void {
    processingProgress.value = pct;
    const elapsedSec = (Date.now() - exportStartTimeMs) / 1000;
    if (pct >= 5 && pct < 100 && elapsedSec >= 1) {
      const remainingSec = Math.max(1, Math.round((elapsedSec * (100 - pct)) / pct));
      statusLabel.value = `Encoding MP4 locally… ~${remainingSec}s left`;
    } else {
      statusLabel.value = 'Encoding MP4 locally…';
    }
  }

  function triggerImmediateDownload(url: string, filename: string): void {
    const anchor = downloadAnchorRef.value;
    if (!anchor) return;
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
  }

  async function handleExport(): Promise<void> {
    const file = sourceFile.value;
    const meta = metadata.value;
    const videoCodec = capabilities.value.preferredVideoCodec;
    if (!file || !meta || !videoCodec || !canExport.value) return;

    clearExportedOutput();
    errorMessage.value = '';
    errorCode.value = '';
    showDiagnostics.value = false;
    processing.value = true;
    processingProgress.value = 0;
    statusLabel.value = 'Encoding MP4 locally…';
    exportStartTimeMs = Date.now();

    try {
      const dims = outputDimensions.value;
      const plan = bitratePlan.value;
      const result = await engine.transcodeVideo({
        file,
        startSec: trimStart.value,
        endSec: trimEnd.value,
        width: dims.width,
        height: dims.height,
        videoBitrateBps: plan.videoBitrateBps,
        audioBitrateBps: plan.audioBitrateBps,
        muteAudio: effectiveMute.value,
        videoCodec,
        audioCodec: effectiveMute.value ? null : capabilities.value.preferredAudioCodec,
        onProgress: updateStatusWithEta,
      });

      const filename = buildOutputFileName(file.name, { isTrimmed: isTrimmed.value });
      const url = session.urls.create(result.blob);
      exportedUrl.value = url;
      exportedName.value = filename;
      exportedBytes.value = result.bytes.byteLength;
      exportedFile.value = new File([result.blob], filename, { type: result.mime });
      previewSource.value = 'output';
      session.markClean();
      triggerImmediateDownload(url, filename);
      if (!effectiveMute.value && !result.audioIncluded) {
        showToast(
          `Exported ${formatByteSize(result.bytes.byteLength)} MP4 without audio — this browser could not encode the audio track.`,
          'warning',
        );
      } else {
        showToast(`Exported ${formatByteSize(result.bytes.byteLength)} MP4`, 'success');
      }
    } catch (err) {
      if (err instanceof VideoEngineError && err.code === 'CANCELLED') {
        showToast('Export cancelled');
        return;
      }
      const code: VideoEngineErrorCode =
        err instanceof VideoEngineError ? err.code : 'TRANSCODE_FAILED';
      errorCode.value = code;
      errorMessage.value =
        err instanceof Error ? err.message : 'Video encoding failed in this browser.';
      showDiagnostics.value = true;
    } finally {
      processing.value = false;
      processingProgress.value = null;
    }
  }

  function handleCancel(): void {
    engine.cancel();
    processing.value = false;
    processingProgress.value = null;
  }

  function wipeSession(): void {
    engine.cancel();
    stageRef.value?.releaseMediaElement();
    clearExportedOutput();
    const oldSourceUrl = sourceUrl.value;
    sourceUrl.value = '';
    sourceFile.value = null;
    metadata.value = null;
    if (oldSourceUrl) {
      session.urls.revoke(oldSourceUrl);
    }
    trimStart.value = 0;
    trimEnd.value = 0;
    guardrailWarnings.value = [];
    guardrailAccepted.value = false;
    errorMessage.value = '';
    errorCode.value = '';
    showDiagnostics.value = false;
    mobileInspectorOpen.value = false;
    showShortcuts.value = false;
    session.markClean();
  }

  function handlePreviewModeChange(value: string): void {
    if (value === 'source' || value === 'output') {
      previewSource.value = value;
    }
  }

  watch([sizePreset, customTargetMb, resolutionPreset, muteAudio, customBitrateKbpsText], () => {
    if (exportedUrl.value) {
      clearExportedOutput();
      session.markDirty();
    }
  });

  function onWindowDrop(event: DragEvent): void {
    const dropzoneActive =
      !sourceFile.value &&
      capabilitiesChecked.value &&
      capabilities.value.supported &&
      !processing.value;
    if (dropzoneActive) {
      return;
    }
    event.preventDefault();
    if (!sourceFile.value || !capabilities.value.supported || processing.value) {
      return;
    }
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      void handleFiles(Array.from(files));
    }
  }

  session.onCleanup(() => {
    engine.dispose();
  });

  onMounted(async () => {
    if (typeof window !== 'undefined') {
      window.addEventListener('dragover', onWindowDragOver);
      window.addEventListener('drop', onWindowDrop);
    }
    capabilities.value = await detectCapabilities();
    capabilitiesChecked.value = true;
  });

  onBeforeUnmount(() => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('dragover', onWindowDragOver);
      window.removeEventListener('drop', onWindowDrop);
    }
  });

  useKeyboardShortcuts(() => [
    {
      id: 'video-shortcuts',
      keys: '?',
      label: 'Toggle shortcuts',
      match: (e) => e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey,
      handler: () => {
        showShortcuts.value = !showShortcuts.value;
      },
    },
    {
      id: 'video-escape',
      keys: 'Esc',
      label: 'Cancel / close panel',
      match: (e) => e.key === 'Escape',
      allowInInput: true,
      handler: () => {
        if (processing.value) {
          handleCancel();
        } else if (showShortcuts.value) {
          showShortcuts.value = false;
        } else if (mobileInspectorOpen.value) {
          mobileInspectorOpen.value = false;
        }
      },
    },
    {
      id: 'video-play-pause',
      keys: 'Space',
      label: 'Play / pause preview',
      match: (e) =>
        e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey && !!sourceFile.value,
      handler: () => {
        stageRef.value?.togglePlayback();
      },
    },
    {
      id: 'video-set-in',
      keys: 'I',
      label: 'Set trim Start (In)',
      match: (e) =>
        e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.metaKey && !e.altKey && !!sourceFile.value,
      handler: () => {
        const time = stageRef.value?.getCurrentPlayhead();
        if (time !== undefined) {
          updateTrimStart(time);
        }
      },
    },
    {
      id: 'video-set-out',
      keys: 'O',
      label: 'Set trim End (Out)',
      match: (e) =>
        e.key.toLowerCase() === 'o' && !e.ctrlKey && !e.metaKey && !e.altKey && !!sourceFile.value,
      handler: () => {
        const time = stageRef.value?.getCurrentPlayhead();
        if (time !== undefined) {
          updateTrimEnd(time);
        }
      },
    },
    {
      id: 'video-mute',
      keys: 'M',
      label: 'Toggle mute audio',
      match: (e) =>
        e.key.toLowerCase() === 'm' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !!sourceFile.value &&
        !!metadata.value?.hasAudio &&
        capabilities.value.audioEncodeSupported,
      handler: () => {
        muteAudio.value = !muteAudio.value;
      },
    },
    {
      id: 'video-export',
      keys: '⌘/Ctrl + S',
      label: 'Export MP4',
      match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's' && canExport.value,
      allowInInput: true,
      handler: () => {
        void handleExport();
      },
    },
  ]);

  return {
    tool,
    WEBCODECS_UNSUPPORTED_NOTICE,
    shortcutsList: VIDEO_SHORTCUTS,
    previewToggleOptions: VIDEO_PREVIEW_TOGGLE_OPTIONS,
    capabilitiesChecked,
    capabilities,
    sourceFile,
    sourceUrl,
    metadata,
    trimStart,
    trimEnd,
    sizePreset,
    customTargetMb,
    resolutionPreset,
    muteAudio,
    loopTrimRange,
    customBitrateKbpsText,
    previewSource,
    exportedUrl,
    exportedName,
    exportedFile,
    mobileInspectorOpen,
    showShortcuts,
    processing,
    processingProgress,
    statusLabel,
    guardrailWarnings,
    guardrailAccepted,
    errorMessage,
    errorCode,
    showDiagnostics,
    toastMessage,
    toastTone,
    outputDimensions,
    effectiveMute,
    bitratePlan,
    headerSummary,
    savingsReadout,
    canExport,
    handleFiles,
    updateTrimStart,
    updateTrimEnd,
    handleExport,
    handleCancel,
    wipeSession,
    handlePreviewModeChange,
    showToast,
  };
}
