<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { shallowRef } from 'vue';
import {
  ActionExportBar,
  FileDropzone,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  UiButton,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import DiagnosticsBanner from '@tools/ui/diagnostics';
import GifInspector from './GifInspector.vue';
import GifStage from './GifStage.vue';
import { useGifWorkbench, type VideoMetadataLoader } from './useGifWorkbench.ts';
import { loadVideoMetadata } from './video-frames.ts';

const { loadMetadata = loadVideoMetadata } = defineProps<{
  loadMetadata?: VideoMetadataLoader;
}>();

const stageRef = shallowRef<InstanceType<typeof GifStage> | null>(null);

const {
  tool,
  isWindowDragOver,
  modeOptions,
  shortcuts,
  videoUrl,
  videoMeta,
  currentTime,
  isPlaying,
  trimStart,
  trimEnd,
  loopPreview,
  mode,
  targetWidth,
  fps,
  paletteSize,
  speed,
  loopForever,
  frameScope,
  frameFormat,
  jpegQuality,
  multiFrameCount,
  busy,
  statusLabel,
  progressPct,
  overrideAccepted,
  mobileInspectorOpen,
  shortcutsOpen,
  toast,
  errorBanner,
  gifOutput,
  stillOutputs,
  hasVideo,
  outputDims,
  frameSchedule,
  guardrails,
  blockedBySoftWarning,
  headerSummary,
  primaryActionLabel,
  activeShareFile,
  canCopyStillPng,
  cancelActiveOperation,
  handleFiles,
  handleModeChange,
  handleVideoMounted,
  handleTimeUpdate,
  togglePlay,
  seekPreview,
  stepTime,
  updateTrimStart,
  updateTrimEnd,
  setInAtCurrent,
  setOutAtCurrent,
  handlePrimaryExport,
  copyStillPngToClipboard,
  handleDownloadIndividualStill,
  handleWipe,
} = useGifWorkbench(loadMetadata, stageRef);
</script>

<template>
  <section class="flex min-h-0 flex-1 flex-col">
    <!-- Stage 1: Idle Intake -->
    <div
      v-if="!hasVideo"
      class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-6 py-8"
    >
      <header class="text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">{{ tool.name }}</h1>
        <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
          Trim local clips into palette-optimized GIFs or grab EXIF-free PNG/JPEG still frames.
        </p>
      </header>

      <FileDropzone
        title="Drop a video clip here"
        description="Or pick a browser-playable video from your device"
        formats="MP4 · MOV · M4V · WEBM · MKV"
        accept="video/*,.mp4,.mov,.m4v,.webm,.mkv"
        button-label="Choose video"
        :disabled="busy"
        @files="handleFiles"
      />

      <ProcessingGuardrailStrip
        :active="busy"
        :status-label
        :progress="progressPct"
        class="w-full"
        @cancel="cancelActiveOperation"
      />

      <DiagnosticsBanner
        v-if="errorBanner"
        :input="errorBanner.input"
        :description="errorBanner.description"
        variant="error"
        heading="Could not open video"
        class="w-full"
        @dismiss="errorBanner = null"
      />
    </div>

    <!-- Stage 2: Active Workbench -->
    <div v-else class="flex min-h-0 flex-1 flex-col gap-3">
      <WorkbenchHeader
        :title="tool.name"
        :meta="headerSummary"
        :shortcuts
        :shortcuts-open
        @open-settings="mobileInspectorOpen = true"
        @update:shortcuts-open="shortcutsOpen = $event"
      >
        <template #actions>
          <SegmentedControl
            :model-value="mode"
            :options="modeOptions"
            label="Export mode"
            compact
            @update:model-value="handleModeChange"
          />
        </template>
      </WorkbenchHeader>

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
        :input="errorBanner.input"
        :description="errorBanner.description"
        variant="error"
        heading="Export error"
        @dismiss="errorBanner = null"
      />

      <!-- Main Stage + Collapsible Inspector -->
      <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <GifStage
            ref="stageRef"
            :video-url
            :duration="videoMeta?.duration ?? 0"
            :current-time
            :is-playing
            :mode
            :frame-scope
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

          <ActionExportBar
            :share-file="activeShareFile"
            clear-label="Reset"
            :disabled="busy"
            @clear="handleWipe"
          >
            <UiButton
              variant="primary"
              :disabled="busy || blockedBySoftWarning"
              shortcut="⌘S"
              @click="handlePrimaryExport"
            >
              {{ primaryActionLabel }}
            </UiButton>

            <UiButton
              v-if="canCopyStillPng"
              variant="outline"
              :disabled="busy"
              @click="copyStillPngToClipboard"
            >
              Copy PNG
            </UiButton>
          </ActionExportBar>
        </div>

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
    </div>

    <UiToast
      :message="toast.message.value"
      :tone="toast.tone.value"
      :trigger="toast.trigger.value"
      @dismiss="toast.dismiss"
    />
  </section>

  <WindowDropVeil :visible="isWindowDragOver" />
</template>
