<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { shallowRef } from 'vue';
import {
  ActionExportBar,
  FileDropzone,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteToast,
} from '@suite/ui';
import DiagnosticsBanner from '@suite/ui/diagnostics';
import GifInspector from './GifInspector.vue';
import GifStage from './GifStage.vue';
import { useGifWorkbench, type VideoMetadataLoader } from './useGifWorkbench.ts';
import { loadVideoMetadata } from './video-frames.ts';

const { loadMetadata = loadVideoMetadata } = defineProps<{
  loadMetadata?: VideoMetadataLoader;
}>();

const stageRef = shallowRef<InstanceType<typeof GifStage> | null>(null);

const {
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
  toastMessage,
  toastTone,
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
