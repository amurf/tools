<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { ref, shallowRef } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  ProcessingGuardrailStrip,
  SegmentedControl,
  SuiteButton,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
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
  isWindowDragOver,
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
  acceptGuardrailOverride,
  errorMessage,
  errorCode,
  showDiagnostics,
  toast,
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
  dismissError,
  wipeSession,
  handlePreviewModeChange,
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
      class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-6 py-8"
    >
      <header class="text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
          Trim, resize, mute, and compress MP4, MOV, or WebM videos locally.
        </p>
      </header>

      <div
        v-if="capabilitiesChecked && !capabilities.supported"
        role="status"
        class="w-full space-y-2 rounded-lg border border-border bg-surface p-6 text-center"
      >
        <p class="text-sm font-medium text-ink">
          Local video encoding isn't supported in this browser
        </p>
        <p class="text-xs leading-relaxed text-ink-secondary">
          {{ capabilities.unsupportedReason || WEBCODECS_UNSUPPORTED_NOTICE }}
        </p>
      </div>

      <div v-else class="w-full">
        <FileDropzone
          title="Drop a video to trim or compress"
          description="Hardware-accelerated local MP4 export — strips GPS and device metadata automatically."
          formats="MP4 · MOV · M4V · WEBM · MKV"
          accept="video/*,.mp4,.mov,.m4v,.webm,.mkv"
          button-label="Choose video"
          :disabled="processing || !capabilitiesChecked"
          @files="handleFiles"
        />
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
        heading="Could not open video"
        :description="errorMessage"
        :input="{
          toolId: 'video',
          errorCode: errorCode || 'INVALID_INPUT',
          message: 'Could not open this video file locally.',
        }"
        variant="error"
        class="w-full"
        @dismiss="dismissError"
      />
    </div>

    <!-- Stage 2: Active Trim & Compress Workbench -->
    <div v-else class="flex min-h-0 flex-1 flex-col gap-3">
      <WorkbenchHeader
        :title="tool.name"
        :meta="headerSummary"
        :shortcuts="shortcutsList"
        :shortcuts-open="showShortcuts"
        @open-settings="mobileInspectorOpen = true"
        @update:shortcuts-open="showShortcuts = $event"
      >
        <template #actions>
          <SegmentedControl
            v-if="exportedUrl"
            :model-value="previewSource"
            :options="previewToggleOptions"
            label="Preview source"
            compact
            @update:model-value="handlePreviewModeChange"
          />
        </template>
      </WorkbenchHeader>

      <ProcessingGuardrailStrip
        :active="processing"
        :status-label
        :progress="processingProgress"
        cancellable
        :warnings="guardrailWarnings"
        can-proceed-with-override
        :override-accepted="guardrailAccepted"
        @cancel="handleCancel"
        @override="acceptGuardrailOverride"
      />

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        heading="Export error"
        :description="errorMessage"
        :input="{
          toolId: 'video',
          errorCode: errorCode || 'TRANSCODE_FAILED',
          message: 'Local video encoding failed to complete.',
          fileMime: sourceFile.type || undefined,
          fileSizeBytes: sourceFile.size,
        }"
        variant="error"
        @dismiss="dismissError"
      />

      <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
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

          <ActionExportBar
            :download-url="exportedUrl"
            :download-name="exportedName"
            download-label="Download MP4"
            :share-file="exportedFile"
            clear-label="Reset"
            :disabled="processing"
            @downloaded="toast.show('MP4 download started')"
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
    </div>

    <SuiteToast
      :message="toast.message.value"
      :tone="toast.tone.value"
      :trigger="toast.trigger.value"
      @dismiss="toast.dismiss"
    />
  </section>

  <WindowDropVeil :visible="isWindowDragOver" />
</template>
