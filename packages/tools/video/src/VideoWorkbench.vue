<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { ref } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  SegmentedControl,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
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
const wb = useVideoWorkbench({ detectCapabilities, createEngine, stageRef });
</script>

<template>
  <section class="flex min-h-0 flex-1 flex-col">
    <div
      v-if="
        !wb.sourceFile.value && wb.capabilitiesChecked.value && !wb.capabilities.value.supported
      "
      class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-6 py-8"
    >
      <header class="text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">{{ wb.tool.name }}</h1>
        <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
          Trim, resize, mute, and compress MP4, MOV, or WebM videos locally.
        </p>
      </header>
      <div
        role="status"
        class="w-full space-y-2 rounded-lg border border-border bg-surface p-6 text-center"
      >
        <p class="text-sm font-medium text-ink">
          Local video encoding isn't supported in this browser
        </p>
        <p class="text-xs leading-relaxed text-ink-secondary">
          {{ wb.capabilities.value.unsupportedReason || wb.WEBCODECS_UNSUPPORTED_NOTICE }}
        </p>
      </div>
    </div>

    <ToolIntakeStage
      v-else-if="!wb.sourceFile.value"
      :title="wb.tool.name"
      description="Trim, resize, mute, and compress MP4, MOV, or WebM videos locally."
      drop-title="Drop a video to trim or compress"
      drop-description="Hardware-accelerated local MP4 export — strips GPS and device metadata automatically."
      formats="MP4 · MOV · M4V · WEBM · MKV"
      accept="video/*,.mp4,.mov,.m4v,.webm,.mkv"
      button-label="Choose video"
      :disabled="!wb.capabilitiesChecked.value"
      :processing="wb.processing.value"
      :status-label="wb.statusLabel.value"
      :progress="wb.processingProgress.value"
      @files="wb.handleFiles"
      @cancel="wb.handleCancel"
    >
      <template #error>
        <DiagnosticsBanner
          v-if="wb.showDiagnostics.value && wb.errorMessage.value"
          heading="Could not open video"
          variant="error"
          class="mt-4 w-full"
          :description="wb.errorMessage.value"
          :input="{ toolId: 'video', errorCode: wb.errorCode.value || 'INVALID_INPUT' }"
          @dismiss="wb.clearError"
        />
      </template>
    </ToolIntakeStage>

    <div v-else class="flex min-h-0 flex-1 flex-col gap-3 py-1">
      <WorkbenchHeader
        v-model:shortcuts-open="wb.showShortcuts.value"
        :title="wb.tool.name"
        :meta="wb.headerSummary.value"
        :shortcuts="wb.shortcutsList"
        @open-settings="wb.mobileInspectorOpen.value = true"
      >
        <template #actions>
          <SegmentedControl
            v-if="wb.exportedUrl.value"
            :model-value="wb.previewSource.value"
            :options="wb.previewToggleOptions"
            label="Preview source"
            compact
            @update:model-value="wb.handlePreviewModeChange"
          />
        </template>
      </WorkbenchHeader>

      <ToolFeedbackRegion
        tool-id="video"
        :processing="wb.processing.value"
        :status-label="wb.statusLabel.value"
        :progress="wb.processingProgress.value"
        :warnings="wb.guardrails.warnings.value"
        :override-accepted="wb.guardrails.overrideAccepted.value"
        :error-message="wb.errorMessage.value"
        :error-code="wb.errorCode.value || 'TRANSCODE_FAILED'"
        :show-diagnostics="wb.showDiagnostics.value && Boolean(wb.errorMessage.value)"
        fallback-error="Video encoding failed in this browser."
        :file-mime="wb.sourceFile.value.type || undefined"
        :file-size-bytes="wb.sourceFile.value.size"
        @cancel="wb.handleCancel"
        @override="wb.guardrails.acceptOverride"
        @dismiss-error="wb.clearError"
      />

      <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <VideoStage
            ref="stageRef"
            :source-url="wb.sourceUrl.value"
            :exported-url="wb.exportedUrl.value"
            :preview-source="wb.previewSource.value"
            :duration="wb.metadata.value?.duration ?? 0"
            :trim-start="wb.trimStart.value"
            :trim-end="wb.trimEnd.value"
            :loop-trim-range="wb.settings.value.loopTrimRange"
            :mute-audio="wb.effectiveMute.value"
            :disabled="wb.processing.value"
            @update:trim-start="wb.updateTrimStart"
            @update:trim-end="wb.updateTrimEnd"
            @set-in="wb.updateTrimStart"
            @set-out="wb.updateTrimEnd"
          />

          <ActionExportBar
            :download-url="wb.exportedUrl.value"
            :download-name="wb.exportedName.value"
            download-label="Download MP4"
            :share-file="wb.exportedFile.value"
            clear-label="Reset"
            :disabled="wb.processing.value"
            @downloaded="wb.toast.show('MP4 download started')"
            @clear="wb.wipeSession"
          >
            <UiButton
              v-if="!wb.exportedUrl.value"
              variant="primary"
              shortcut="⌘S"
              :disabled="!wb.canExport.value"
              @click="wb.handleExport"
            >
              Export MP4
            </UiButton>
            <span
              v-if="wb.savingsReadout.value"
              class="font-mono text-xs text-success tabular-nums"
            >
              {{ wb.savingsReadout.value }}
            </span>
          </ActionExportBar>
        </div>

        <VideoInspector
          v-model:mobile-open="wb.mobileInspectorOpen.value"
          :settings="wb.settings.value"
          :effective-mute="wb.effectiveMute.value"
          :has-audio="wb.metadata.value?.hasAudio ?? false"
          :audio-encode-supported="wb.capabilities.value.audioEncodeSupported"
          :bitrate-plan="wb.bitratePlan.value"
          :output-dimensions="wb.outputDimensions.value"
          :metadata-tag-count="wb.metadata.value?.metadataTagCount ?? 0"
          :disabled="wb.processing.value"
          @patch="wb.patchSettings"
        />
      </div>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
