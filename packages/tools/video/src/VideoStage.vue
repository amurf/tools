<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { clampNumber } from '@tools/core';
import { UiButton, UiSlider } from '@tools/ui';
import { formatTimecode } from './video-math.ts';

const {
  sourceUrl,
  exportedUrl,
  previewSource,
  duration,
  trimStart,
  trimEnd,
  loopTrimRange,
  muteAudio,
  disabled = false,
} = defineProps<{
  sourceUrl: string;
  exportedUrl: string;
  previewSource: 'source' | 'output';
  duration: number;
  trimStart: number;
  trimEnd: number;
  loopTrimRange: boolean;
  muteAudio: boolean;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:trimStart': [value: number];
  'update:trimEnd': [value: number];
  setIn: [timeSec: number];
  setOut: [timeSec: number];
}>();

const videoRef = ref<HTMLVideoElement | null>(null);
const isPlaying = ref(false);
const currentTime = ref(0);
const outputDuration = ref<number | null>(null);

const activeSrc = computed(() =>
  previewSource === 'output' && exportedUrl ? exportedUrl : sourceUrl,
);
const trimmedDuration = computed(() => Math.max(0, trimEnd - trimStart));
const activeDuration = computed(() =>
  previewSource === 'output'
    ? outputDuration.value && outputDuration.value > 0
      ? outputDuration.value
      : trimmedDuration.value
    : duration,
);
const sliderMax = computed(() => Math.max(0.1, Math.round(duration * 10) / 10));
const playheadMax = computed(() => Math.max(0.1, Math.round(activeDuration.value * 100) / 100));

const timeline = computed(() => {
  const isSrc = previewSource === 'source' && sliderMax.value > 0;
  const startX = isSrc ? clampNumber((trimStart / sliderMax.value) * 1000, 0, 1000) : 0;
  const endX = isSrc ? clampNumber((trimEnd / sliderMax.value) * 1000, 0, 1000) : 1000;
  return {
    startX,
    spanW: isSrc ? Math.max(4, endX - startX) : 1000,
    playheadX:
      playheadMax.value > 0
        ? clampNumber((currentTime.value / playheadMax.value) * 1000 - 2, 0, 996)
        : 0,
  };
});

function syncTime(value: number): void {
  currentTime.value = value;
  if (videoRef.value) videoRef.value.currentTime = value;
}

function togglePlayback(): void {
  const el = videoRef.value;
  if (!el) return;
  if (!el.paused) {
    el.pause();
    return;
  }
  if (previewSource === 'source' && (el.currentTime < trimStart || el.currentTime >= trimEnd)) {
    syncTime(trimStart);
  }
  void el.play().catch(() => {});
}

function getCurrentPlayhead(): number {
  const el = videoRef.value;
  return el && el.readyState > 0 && Number.isFinite(el.currentTime)
    ? el.currentTime
    : currentTime.value;
}

function handleLoadedMetadata(): void {
  const el = videoRef.value;
  if (el && previewSource === 'output' && Number.isFinite(el.duration) && el.duration > 0) {
    outputDuration.value = el.duration;
  }
}

function handleTimeUpdate(): void {
  const el = videoRef.value;
  if (!el) return;
  currentTime.value = el.currentTime;
  if (previewSource === 'source' && !el.paused && el.currentTime >= trimEnd) {
    if (loopTrimRange) syncTime(trimStart);
    else {
      el.pause();
      syncTime(trimEnd);
    }
  }
}

const trimSliders = computed(() => [
  {
    label: 'Trim start',
    value: trimStart,
    onUpdate: (val: number) => {
      emit('update:trimStart', val);
      if (previewSource === 'source') syncTime(val);
    },
  },
  {
    label: 'Trim end',
    value: trimEnd,
    onUpdate: (val: number) => {
      emit('update:trimEnd', val);
      if (videoRef.value && previewSource === 'source' && videoRef.value.currentTime > val) {
        syncTime(val);
      }
    },
  },
]);

function releaseMediaElement(): void {
  const el = videoRef.value;
  if (!el) return;
  el.pause();
  el.removeAttribute('src');
  el.load();
  isPlaying.value = false;
  currentTime.value = 0;
  outputDuration.value = null;
}

watch(activeSrc, () => {
  isPlaying.value = false;
  currentTime.value = 0;
  outputDuration.value = null;
});

onBeforeUnmount(releaseMediaElement);
defineExpose({ togglePlayback, getCurrentPlayhead, releaseMediaElement });
</script>

<template>
  <div
    class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-surface"
  >
    <div
      class="relative flex min-h-56 flex-1 items-center justify-center bg-surface-subtle p-3 sm:min-h-80"
    >
      <video
        ref="videoRef"
        :src="activeSrc"
        :muted="previewSource === 'source' ? muteAudio : false"
        preload="metadata"
        playsinline
        :aria-label="
          previewSource === 'output' ? 'Compressed video preview' : 'Source video preview'
        "
        class="max-h-[52dvh] w-full rounded object-contain"
        @loadedmetadata="handleLoadedMetadata"
        @play="isPlaying = true"
        @pause="isPlaying = false"
        @ended="isPlaying = false"
        @timeupdate="handleTimeUpdate"
      />
    </div>

    <div class="space-y-3 border-t border-border bg-surface p-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <UiButton variant="outline" compact shortcut="Space" :disabled @click="togglePlayback">
            {{ isPlaying ? 'Pause' : 'Play' }}
          </UiButton>
          <template v-if="previewSource === 'source'">
            <UiButton
              variant="ghost"
              compact
              shortcut="I"
              :disabled
              @click="emit('setIn', getCurrentPlayhead())"
            >
              Set In
            </UiButton>
            <UiButton
              variant="ghost"
              compact
              shortcut="O"
              :disabled
              @click="emit('setOut', getCurrentPlayhead())"
            >
              Set Out
            </UiButton>
          </template>
        </div>

        <p class="font-mono text-xs text-ink-secondary tabular-nums">
          <span v-if="previewSource === 'output'">
            Compressed · {{ formatTimecode(currentTime) }} / {{ formatTimecode(activeDuration) }}
          </span>
          <span v-else>
            {{ formatTimecode(trimStart) }} – {{ formatTimecode(trimEnd) }} ·
            <strong class="font-medium text-ink">{{ formatTimecode(trimmedDuration) }}</strong>
          </span>
        </p>
      </div>

      <div class="space-y-1.5">
        <svg
          v-if="previewSource === 'source'"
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
          :max="playheadMax"
          :step="0.05"
          :value-label="`${formatTimecode(currentTime)} / ${formatTimecode(activeDuration)}`"
          :disabled
          @update:model-value="syncTime(clampNumber($event, 0, activeDuration))"
        />
      </div>

      <div
        v-if="previewSource === 'source'"
        class="grid gap-3 border-t border-border pt-3 sm:grid-cols-2"
      >
        <UiSlider
          v-for="slider in trimSliders"
          :key="slider.label"
          :model-value="slider.value"
          :label="slider.label"
          :min="0"
          :max="sliderMax"
          :step="0.1"
          :value-label="formatTimecode(slider.value)"
          :disabled
          @update:model-value="slider.onUpdate"
        />
      </div>
    </div>
  </div>
</template>
