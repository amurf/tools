<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  type GuardrailWarning,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteToast,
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
import VideoInspector from './VideoInspector.vue';
import VideoStage from './VideoStage.vue';

const { detectCapabilities = detectWebCodecsCapabilities, createEngine = createVideoEngine } =
  defineProps<{
    detectCapabilities?: () => Promise<WebCodecsCapabilities>;
    createEngine?: () => VideoEngine;
  }>();

const tool = getToolById('video');
const session = useToolSession();
const stageRef = ref<InstanceType<typeof VideoStage> | null>(null);
const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: 'Space', label: 'Play / pause preview' },
  { keys: 'I', label: 'Set trim Start (In)' },
  { keys: 'O', label: 'Set trim End (Out)' },
  { keys: 'M', label: 'Toggle mute audio' },
  { keys: '⌘/Ctrl + S', label: 'Export MP4' },
  { keys: 'Esc', label: 'Cancel / close panel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const previewToggleOptions: readonly SegmentedOption[] = [
  { value: 'source', label: 'Source' },
  { value: 'output', label: 'Output' },
];

// Capability detection state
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

// Active video session state
const sourceFile = shallowRef<File | null>(null);
const sourceUrl = ref('');
const metadata = ref<VideoMetadata | null>(null);
const trimStart = ref(0);
const trimEnd = ref(0);

// Settings
const sizePreset = ref<VideoSizePreset>('discord');
const customTargetMb = ref(String(DEFAULT_CUSTOM_TARGET_MB));
const resolutionPreset = ref<VideoResolutionPreset>('original');
const muteAudio = ref(false);
const loopTrimRange = ref(true);
const customBitrateKbpsText = ref('');

// Export / result state
const previewSource = ref<'source' | 'output'>('source');
const exportedUrl = ref('');
const exportedName = ref('');
const exportedBytes = ref(0);
const exportedFile = shallowRef<File | null>(null);

// UI & processing state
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

const engine: VideoEngine = createEngine();
const pendingRevokeTimers = new Set<ReturnType<typeof setTimeout>>();
let exportStartTimeMs = 0;

/**
 * Defers ObjectURL revocation briefly after detaching `<video>` so WebKit's
 * out-of-process media loader finishes cancelling in-flight blob reads cleanly.
 * Any remaining tracked URLs are revoked immediately on route leave / unmount.
 */
function scheduleUrlRevoke(url: string): void {
  if (!url) return;
  const timer = setTimeout(() => {
    pendingRevokeTimers.delete(timer);
    session.urls.revoke(url);
  }, 150);
  pendingRevokeTimers.add(timer);
}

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
    scheduleUrlRevoke(oldUrl);
  }
}

function showToast(message: string): void {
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
    scheduleUrlRevoke(sourceUrl.value);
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
    const code: VideoEngineErrorCode = err instanceof VideoEngineError ? err.code : 'INVALID_INPUT';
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
    showToast(`Exported ${formatByteSize(result.bytes.byteLength)} MP4`);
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
    scheduleUrlRevoke(oldSourceUrl);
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

session.onCleanup(() => {
  for (const timer of pendingRevokeTimers) {
    clearTimeout(timer);
  }
  pendingRevokeTimers.clear();
  engine.dispose();
});

onMounted(async () => {
  capabilities.value = await detectCapabilities();
  capabilitiesChecked.value = true;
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
    match: (e) => e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey && !!sourceFile.value,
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
</script>

<template>
  <section class="flex min-h-0 flex-1 flex-col">
    <!-- Hidden anchor for 1-click export download -->
    <a ref="downloadAnchorRef" class="sr-only" tabindex="-1" aria-hidden="true">Download MP4</a>

    <!-- Stage 1: Capability Check / Idle Dropzone -->
    <div
      v-if="!sourceFile"
      class="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center gap-6 py-8"
    >
      <header class="space-y-1.5 text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="text-sm text-ink-secondary">
          Trim, resize, mute, and compress MP4, MOV, or WebM videos locally with WebCodecs.
        </p>
      </header>

      <div
        v-if="capabilitiesChecked && !capabilities.supported"
        role="status"
        class="w-full space-y-2 rounded-lg border border-border bg-surface p-6 text-center"
      >
        <p class="text-sm font-medium text-ink">WebCodecs unavailable in this browser</p>
        <p class="text-xs leading-relaxed text-ink-secondary">
          {{ capabilities.unsupportedReason || WEBCODECS_UNSUPPORTED_NOTICE }}
        </p>
      </div>

      <div v-else class="w-full space-y-3">
        <FileDropzone
          title="Drop a video to trim or compress"
          description="Hardware-accelerated local MP4 export — strips GPS and device metadata automatically."
          formats=".mp4 · .mov · .webm"
          accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
          button-label="Choose video"
          :disabled="processing || !capabilitiesChecked"
          @files="handleFiles"
        />
        <p class="text-center text-xs text-ink-muted">Stays on your device · Zero uploads</p>
      </div>

      <ProcessingGuardrailStrip
        v-if="processing"
        active
        :status-label
        :progress="processingProgress"
        cancellable
        class="w-full"
        @cancel="handleCancel"
      />

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        :input="{
          toolId: 'video',
          errorCode: errorCode || 'INVALID_INPUT',
          message: errorMessage,
        }"
        variant="error"
        class="w-full"
        @dismiss="showDiagnostics = false"
      />
    </div>

    <!-- Stage 2: Active Trim & Compress Workbench -->
    <div v-else class="flex min-h-0 flex-1 flex-col gap-3">
      <header
        class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5"
      >
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <h1 class="text-sm font-medium text-ink">{{ tool.name }}</h1>
          <span aria-hidden="true" class="hidden text-border-strong sm:inline">|</span>
          <p class="font-mono text-xs text-ink-secondary tabular-nums">
            {{ headerSummary }}
          </p>
        </div>

        <div class="flex items-center gap-1.5">
          <SegmentedControl
            v-if="exportedUrl"
            :model-value="previewSource"
            :options="previewToggleOptions"
            label="Preview source"
            compact
            @update:model-value="handlePreviewModeChange"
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
            :open="showShortcuts"
            :shortcuts="shortcutsList"
            @toggle="showShortcuts = !showShortcuts"
            @close="showShortcuts = false"
          />
        </div>
      </header>

      <ProcessingGuardrailStrip
        :active="processing"
        :status-label
        :progress="processingProgress"
        cancellable
        :warnings="guardrailWarnings"
        can-proceed-with-override
        :override-accepted="guardrailAccepted"
        @cancel="handleCancel"
        @override="guardrailAccepted = true"
      />

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        :input="{
          toolId: 'video',
          errorCode: errorCode || 'TRANSCODE_FAILED',
          message: errorMessage,
          fileMime: sourceFile.type || undefined,
          fileSizeBytes: sourceFile.size,
        }"
        variant="error"
        @dismiss="showDiagnostics = false"
      />

      <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row">
        <VideoStage
          ref="stageRef"
          :source-url
          :exported-url
          :preview-source
          :duration="metadata?.duration ?? 0"
          :trim-start
          :trim-end
          :loop-trim-range
          :mute-audio="effectiveMute"
          :disabled="processing"
          @update:trim-start="updateTrimStart"
          @update:trim-end="updateTrimEnd"
          @set-in="updateTrimStart"
          @set-out="updateTrimEnd"
        />

        <VideoInspector
          :mobile-open="mobileInspectorOpen"
          :size-preset
          :custom-target-mb
          :resolution-preset
          :mute-audio="effectiveMute"
          :has-audio="metadata?.hasAudio ?? false"
          :audio-encode-supported="capabilities.audioEncodeSupported"
          :loop-trim-range
          :custom-bitrate-kbps-text
          :bitrate-plan
          :output-dimensions
          :metadata-tag-count="metadata?.metadataTagCount ?? 0"
          :disabled="processing"
          @update:mobile-open="mobileInspectorOpen = $event"
          @update:size-preset="sizePreset = $event"
          @update:custom-target-mb="customTargetMb = $event"
          @update:resolution-preset="resolutionPreset = $event"
          @update:mute-audio="muteAudio = $event"
          @update:loop-trim-range="loopTrimRange = $event"
          @update:custom-bitrate-kbps-text="customBitrateKbpsText = $event"
        />
      </div>

      <div
        class="sticky bottom-0 -mx-4 border-t border-border bg-surface/95 px-4 py-2.5 backdrop-blur md:static md:mx-0 md:rounded-lg md:border md:bg-surface md:px-3"
      >
        <ActionExportBar
          :download-url="exportedUrl"
          :download-name="exportedName"
          download-label="Download MP4"
          :share-file="exportedFile"
          clear-label="Reset"
          :disabled="processing"
          @downloaded="showToast('MP4 download started')"
          @clear="wipeSession"
        >
          <SuiteButton
            v-if="!exportedUrl"
            variant="primary"
            shortcut="⌘S"
            :disabled="!canExport"
            @click="handleExport"
          >
            Export MP4
          </SuiteButton>
          <span v-if="savingsReadout" class="font-mono text-xs text-success tabular-nums">
            {{ savingsReadout }}
          </span>
        </ActionExportBar>
      </div>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
