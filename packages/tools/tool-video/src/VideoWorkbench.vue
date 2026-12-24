<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { ref, shallowRef } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteToast,
} from '@suite/ui';
import { createVideoEngine, type VideoEngine } from './video-engine.ts';
import { detectWebCodecsCapabilities, type WebCodecsCapabilities } from './webcodecs-support.ts';
import VideoInspector from './VideoInspector.vue';
import VideoStage from './VideoStage.vue';
import { useVideoWorkbench } from './useVideoWorkbench.ts';

const { detectCapabilities = detectWebCodecsCapabilities, createEngine = createVideoEngine } =
  defineProps<{
    detectCapabilities?: () => Promise<WebCodecsCapabilities>;
    createEngine?: () => VideoEngine;
  }>();

const stageRef = ref<InstanceType<typeof VideoStage> | null>(null);
const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const {
  tool,
  WEBCODECS_UNSUPPORTED_NOTICE,
  shortcutsList,
  previewToggleOptions,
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
} = useVideoWorkbench({
  detectCapabilities,
  createEngine,
  stageRef,
  downloadAnchorRef,
});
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
          formats=".mp4 · .mov · .m4v · .webm · .mkv"
          accept="video/*,.mp4,.mov,.m4v,.webm,.mkv"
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

      <div
        v-if="errorMessage"
        role="alert"
        class="w-full rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-danger"
      >
        {{ errorMessage }}
      </div>

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        :input="{
          toolId: 'video',
          errorCode: errorCode || 'INVALID_INPUT',
          message: 'Could not open this video file locally.',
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

      <div
        v-if="errorMessage"
        role="alert"
        class="rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-danger"
      >
        {{ errorMessage }}
      </div>

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        :input="{
          toolId: 'video',
          errorCode: errorCode || 'TRANSCODE_FAILED',
          message: 'Local video encoding failed to complete.',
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

    <SuiteToast :message="toastMessage" :tone="toastTone" @dismiss="toastMessage = ''" />
  </section>
</template>
