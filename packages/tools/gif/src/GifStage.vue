<script setup lang="ts">
import { computed, ref } from 'vue';
import { clampNumber, formatByteSize } from '@tools/core';
import { SegmentedControl, UiButton, UiSlider, UiSwitch } from '@tools/ui';
import { formatTimestamp } from './gif-schedule.ts';
import type {
  FrameGrabScope,
  GifOutputPreview,
  GifWorkbenchMode,
  StillOutputPreview,
} from './useGifWorkbench.ts';

export type { GifOutputPreview, StillOutputPreview };

const {
  videoUrl,
  duration,
  currentTime,
  isPlaying,
  mode,
  frameScope = 'single',
  trimStart,
  trimEnd,
  loopPreview,
  gifOutput = null,
  stillOutputs = [],
  busy = false,
} = defineProps<{
  videoUrl: string;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  mode: GifWorkbenchMode;
  frameScope?: FrameGrabScope;
  trimStart: number;
  trimEnd: number;
  loopPreview: boolean;
  gifOutput?: GifOutputPreview | null;
  stillOutputs?: readonly StillOutputPreview[];
  busy?: boolean;
}>();

const emit = defineEmits<{
  togglePlay: [];
  stepTime: [deltaSeconds: number];
  seekTo: [timeSeconds: number];
  'update:trimStart': [value: number];
  'update:trimEnd': [value: number];
  'update:loopPreview': [value: boolean];
  setInAtCurrent: [];
  setOutAtCurrent: [];
  videoMounted: [video: HTMLVideoElement | null];
  timeUpdate: [timeSeconds: number];
  playStateChange: [playing: boolean];
  downloadStill: [item: StillOutputPreview];
}>();

const STEP_BTNS = [
  { label: '−0.05s', shortcut: ',', delta: -0.05 },
  { label: '+0.05s', shortcut: '.', delta: 0.05 },
] as const;

const stageTab = ref<'source' | 'result'>('source');
const hasResult = computed(
  () => (mode === 'gif' && !!gifOutput) || (mode === 'frame' && stillOutputs.length > 0),
);
const showTrimControls = computed(() => mode === 'gif' || frameScope === 'multi');
const stageTabOptions = computed(() => [
  { value: 'source', label: 'Source video' },
  { value: 'result', label: mode === 'gif' ? 'Encoded GIF' : `Captured (${stillOutputs.length})` },
]);
const activeView = computed<'source' | 'result'>(() =>
  stageTab.value === 'result' && hasResult.value ? 'result' : 'source',
);
const sourceDisabled = computed(() => busy || activeView.value !== 'source');

const gifPlatformFitLabel = computed(() => {
  if (!gifOutput) return '';
  const mb = gifOutput.bytes / (1024 * 1024);
  if (mb <= 5) return 'Fits Slack (5 MB) · GitHub / Discord (10 MB)';
  if (mb <= 10) return 'Fits GitHub / Discord (10 MB) · Over Slack 5 MB';
  return 'Over 10 MB — lower width or FPS for smaller uploads';
});

const timeline = computed(() => {
  const startX =
    showTrimControls.value && duration > 0
      ? clampNumber((trimStart / duration) * 1000, 0, 1000)
      : 0;
  const endX =
    showTrimControls.value && duration > 0
      ? clampNumber((trimEnd / duration) * 1000, 0, 1000)
      : 1000;
  return {
    startX,
    spanW: showTrimControls.value && duration > 0 ? Math.max(4, endX - startX) : 1000,
    playheadX: duration > 0 ? clampNumber((currentTime / duration) * 1000 - 2, 0, 996) : 0,
  };
});

const trimSliders = computed(() => [
  { label: 'Trim start', value: trimStart, onUpdate: (v: number) => emit('update:trimStart', v) },
  { label: 'Trim end', value: trimEnd, onUpdate: (v: number) => emit('update:trimEnd', v) },
]);

const setVideoElement = (el: unknown): void =>
  emit('videoMounted', el instanceof HTMLVideoElement ? el : null);

function onVideoTimeUpdate(event: Event): void {
  if (event.target instanceof HTMLVideoElement) emit('timeUpdate', event.target.currentTime);
}

function onStageTabChange(value: string): void {
  if (value === 'source' || value === 'result') stageTab.value = value;
}

defineExpose({
  showResultPreview: () => (stageTab.value = 'result'),
  showSourcePreview: () => (stageTab.value = 'source'),
});
</script>

<template>
  <div
    class="flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-surface"
  >
    <div
      v-if="hasResult"
      class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2"
    >
      <SegmentedControl
        :model-value="activeView"
        :options="stageTabOptions"
        label="Preview view"
        compact
        @update:model-value="onStageTabChange"
      />
    </div>

    <div
      class="ui-checker-backdrop flex min-h-64 flex-1 items-center justify-center p-4"
      :class="activeView === 'source' ? '' : 'hidden'"
    >
      <video
        :ref="setVideoElement"
        :src="videoUrl"
        muted
        playsinline
        preload="auto"
        aria-label="Source video preview"
        class="max-h-[48dvh] max-w-full rounded border border-border/60 bg-canvas"
        @timeupdate="onVideoTimeUpdate"
        @play="emit('playStateChange', true)"
        @pause="emit('playStateChange', false)"
        @ended="emit('playStateChange', false)"
      />
    </div>

    <div
      v-if="activeView === 'result' && mode === 'gif' && gifOutput"
      class="ui-checker-backdrop flex min-h-64 flex-1 flex-col items-center justify-center gap-3 p-4"
    >
      <img
        :src="gifOutput.url"
        alt="Encoded animated GIF preview"
        class="max-h-[44dvh] max-w-full rounded border border-border/60"
      />
      <div class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs">
        <span class="font-mono font-medium text-ink tabular-nums">{{
          formatByteSize(gifOutput.bytes)
        }}</span>
        <span class="font-mono text-ink-secondary tabular-nums">
          {{ gifOutput.width }}×{{ gifOutput.height }} · {{ gifOutput.frameCount }} frames
        </span>
        <span class="text-ink-muted">{{ gifPlatformFitLabel }}</span>
      </div>
      <p v-if="gifOutput.stale" class="text-xs text-warning">
        Settings changed — export again to update this GIF.
      </p>
    </div>

    <div
      v-else-if="activeView === 'result' && mode === 'frame' && stillOutputs.length > 0"
      class="ui-checker-backdrop flex min-h-64 flex-1 flex-col items-center justify-center gap-3 p-4"
    >
      <div
        v-if="stillOutputs.length === 1 && stillOutputs[0]"
        class="flex flex-col items-center gap-2"
      >
        <img
          :src="stillOutputs[0].url"
          alt="Captured still frame preview"
          class="max-h-[44dvh] max-w-full rounded border border-border/60"
        />
        <p class="font-mono text-xs text-ink-secondary tabular-nums">
          {{ formatByteSize(stillOutputs[0].bytes) }} · {{ stillOutputs[0].width }}×{{
            stillOutputs[0].height
          }}
          · {{ formatTimestamp(stillOutputs[0].timestampSeconds) }} · Zero EXIF
        </p>
      </div>

      <ul v-else class="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <li
          v-for="item in stillOutputs"
          :key="item.filename"
          class="group flex flex-col gap-2 rounded-md border border-border bg-surface p-2"
        >
          <img
            :src="item.url"
            :alt="`Captured frame at ${formatTimestamp(item.timestampSeconds)}`"
            class="aspect-video w-full rounded border border-border/60 object-contain"
          />
          <div class="flex items-center justify-between gap-2 text-[11px]">
            <span class="truncate font-mono text-ink-secondary tabular-nums">
              {{ formatTimestamp(item.timestampSeconds) }} · {{ formatByteSize(item.bytes) }}
            </span>
            <button
              type="button"
              class="min-h-11 shrink-0 rounded border border-border px-3 text-[11px] font-medium text-ink transition-opacity hover:bg-surface-subtle cursor-pointer md:min-h-7 md:px-2 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
              @click="emit('downloadStill', item)"
            >
              Save
            </button>
          </div>
        </li>
      </ul>
    </div>

    <div class="space-y-3 border-t border-border bg-surface px-3 py-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <UiButton
            variant="outline"
            compact
            :disabled="sourceDisabled"
            shortcut="Space"
            @click="emit('togglePlay')"
          >
            {{ isPlaying ? 'Pause' : 'Play' }}
          </UiButton>
          <UiButton
            v-for="btn in STEP_BTNS"
            :key="btn.shortcut"
            variant="outline"
            compact
            :disabled="sourceDisabled"
            :shortcut="btn.shortcut"
            @click="emit('stepTime', btn.delta)"
          >
            {{ btn.label }}
          </UiButton>
          <template v-if="showTrimControls">
            <UiButton
              variant="ghost"
              compact
              :disabled="sourceDisabled"
              shortcut="I"
              @click="emit('setInAtCurrent')"
            >
              Set In
            </UiButton>
            <UiButton
              variant="ghost"
              compact
              :disabled="sourceDisabled"
              shortcut="O"
              @click="emit('setOutAtCurrent')"
            >
              Set Out
            </UiButton>
          </template>
        </div>

        <span class="font-mono text-xs text-ink-secondary tabular-nums">
          {{ formatTimestamp(currentTime) }} / {{ formatTimestamp(duration) }}
        </span>
      </div>

      <div class="space-y-1.5">
        <svg
          v-if="showTrimControls"
          viewBox="0 0 1000 8"
          preserveAspectRatio="none"
          class="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle"
          aria-hidden="true"
        >
          <rect
            :x="timeline.startX"
            :width="timeline.spanW"
            y="0"
            height="8"
            class="fill-accent/30"
          />
          <rect :x="timeline.playheadX" y="0" width="4" height="8" class="fill-accent" />
        </svg>

        <UiSlider
          :model-value="currentTime"
          label="Playhead"
          :min="0"
          :max="duration"
          :step="0.05"
          :value-label="formatTimestamp(currentTime)"
          :disabled="sourceDisabled"
          @update:model-value="emit('seekTo', $event)"
        />
      </div>

      <template v-if="showTrimControls">
        <div class="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
          <UiSlider
            v-for="slider in trimSliders"
            :key="slider.label"
            :model-value="slider.value"
            :label="slider.label"
            :min="0"
            :max="duration"
            :step="0.1"
            :value-label="formatTimestamp(slider.value)"
            :disabled="busy"
            @update:model-value="slider.onUpdate"
          />
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="font-mono text-ink-secondary tabular-nums">
            Clip duration: {{ formatTimestamp(Math.max(0, trimEnd - trimStart)) }}
          </span>
          <UiSwitch
            :model-value="loopPreview"
            label="Loop trimmed range"
            :disabled="busy"
            @update:model-value="emit('update:loopPreview', $event)"
          />
        </div>
      </template>
    </div>
  </div>
</template>
