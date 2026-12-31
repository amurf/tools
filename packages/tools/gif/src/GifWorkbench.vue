<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { shallowRef } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  InspectorPanel,
  SegmentedControl,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import GifInspector from './GifInspector.vue';
import GifStage from './GifStage.vue';
import { useGifWorkbench, type VideoMetadataLoader } from './useGifWorkbench.ts';
import { loadVideoMetadata } from './video-frames.ts';

const { loadMetadata = loadVideoMetadata } = defineProps<{
  loadMetadata?: VideoMetadataLoader;
}>();

const stageRef = shallowRef<InstanceType<typeof GifStage> | null>(null);
const wb = useGifWorkbench(loadMetadata, stageRef);
</script>

<template>
  <section class="flex min-h-0 flex-1 flex-col">
    <ToolIntakeStage
      v-if="!wb.hasVideo.value"
      :title="wb.tool.name"
      description="Trim local clips into palette-optimized GIFs or grab EXIF-free PNG/JPEG still frames."
      drop-title="Drop a video clip here"
      drop-description="Or pick a browser-playable video from your device"
      formats="MP4 · MOV · M4V · WEBM · MKV"
      accept="video/*,.mp4,.mov,.m4v,.webm,.mkv"
      button-label="Choose video"
      :processing="wb.processing.value"
      :status-label="wb.statusLabel.value"
      :progress="wb.processingProgress.value"
      @files="wb.handleFiles"
      @cancel="wb.cancelActiveOperation"
    >
      <template #error>
        <DiagnosticsBanner
          v-if="wb.showDiagnostics.value"
          heading="Could not open video"
          variant="error"
          class="mt-4 w-full"
          :description="wb.errorMessage.value"
          :input="{
            toolId: 'gif',
            errorCode: wb.errorCode.value || 'UNSUPPORTED_VIDEO',
            fileMime: wb.lastErrorFile.value?.mime ?? 'video/unknown',
            fileSizeBytes: wb.lastErrorFile.value?.size,
          }"
          @dismiss="wb.clearError"
        />
      </template>
    </ToolIntakeStage>

    <div v-else class="flex min-h-0 flex-1 flex-col gap-3 py-1">
      <WorkbenchHeader
        v-model:shortcuts-open="wb.showShortcuts.value"
        :title="wb.tool.name"
        :meta="wb.headerSummary.value"
        :shortcuts="wb.shortcuts.value"
        @open-settings="wb.mobileInspectorOpen.value = true"
      >
        <template #actions>
          <SegmentedControl
            :model-value="wb.mode.value"
            :options="wb.modeOptions"
            label="Export mode"
            compact
            @update:model-value="wb.handleModeChange"
          />
        </template>
      </WorkbenchHeader>

      <ToolFeedbackRegion
        tool-id="gif"
        :processing="wb.processing.value"
        :status-label="wb.statusLabel.value"
        :progress="wb.processingProgress.value"
        :warnings="wb.guardrails.warnings.value"
        :can-proceed-with-override="wb.guardrails.canProceedWithOverride.value"
        :override-accepted="wb.guardrails.overrideAccepted.value"
        :error-message="wb.errorMessage.value"
        :error-code="wb.errorCode.value || 'ENCODE_FAILED'"
        :show-diagnostics="wb.showDiagnostics.value"
        fallback-error="Failed to encode animated GIF."
        :file-mime="wb.videoFile.value?.type || 'video/unknown'"
        :file-size-bytes="wb.videoFile.value?.size"
        @cancel="wb.cancelActiveOperation"
        @override="wb.guardrails.acceptOverride"
        @dismiss-error="wb.clearError"
      />

      <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <GifStage
            ref="stageRef"
            :video-url="wb.videoUrl.value"
            :duration="wb.videoMeta.value?.duration ?? 0"
            :current-time="wb.currentTime.value"
            :is-playing="wb.isPlaying.value"
            :mode="wb.mode.value"
            :frame-scope="wb.settings.value.frameScope"
            :trim-start="wb.trimStart.value"
            :trim-end="wb.trimEnd.value"
            :loop-preview="wb.loopPreview.value"
            :gif-output="wb.gifOutput.value"
            :still-outputs="wb.stillOutputs.value"
            :busy="wb.processing.value"
            @toggle-play="wb.togglePlay"
            @step-time="wb.seekPreview(wb.currentTime.value + $event)"
            @seek-to="wb.seekPreview"
            @update:trim-start="wb.setTrim('start', $event)"
            @update:trim-end="wb.setTrim('end', $event)"
            @update:loop-preview="wb.loopPreview.value = $event"
            @set-in-at-current="wb.setTrim('start', wb.currentTime.value)"
            @set-out-at-current="wb.setTrim('end', wb.currentTime.value)"
            @video-mounted="wb.handleVideoMounted"
            @time-update="wb.handleTimeUpdate"
            @play-state-change="wb.isPlaying.value = $event"
            @download-still="wb.handleDownloadIndividualStill"
          />

          <ActionExportBar
            :share-file="wb.activeShareFile.value"
            clear-label="Reset"
            :disabled="wb.processing.value"
            @clear="wb.handleWipe"
          >
            <UiButton
              variant="primary"
              :disabled="wb.processing.value || wb.guardrails.isBlocked.value"
              shortcut="⌘S"
              @click="wb.handlePrimaryExport"
            >
              {{ wb.primaryActionLabel.value }}
            </UiButton>
            <UiButton
              v-if="wb.canCopyStillPng.value"
              variant="outline"
              :disabled="wb.processing.value"
              @click="wb.copyStillPngToClipboard"
            >
              Copy PNG
            </UiButton>
          </ActionExportBar>
        </div>

        <InspectorPanel
          v-model:mobile-open="wb.mobileInspectorOpen.value"
          :title="wb.mode.value === 'gif' ? 'GIF settings' : 'Frame settings'"
          collapsible
        >
          <GifInspector
            :mode="wb.mode.value"
            :settings="wb.settings.value"
            :output-width="wb.outputDims.value.width"
            :output-height="wb.outputDims.value.height"
            :estimated-frames="wb.frameSchedule.value.frameCount"
            :output-duration-seconds="wb.frameSchedule.value.outputDurationSeconds"
            :disabled="wb.processing.value"
            @patch="wb.patchSettings"
          />
        </InspectorPanel>
      </div>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
