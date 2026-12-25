<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { SuiteButton, SuiteSlider } from '@suite/ui';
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
const activeDuration = computed(() => {
  if (previewSource === 'output') {
    return outputDuration.value !== null && outputDuration.value > 0
      ? outputDuration.value
      : trimmedDuration.value;
  }
  return duration;
});
const sliderMax = computed(() => Math.max(0.1, Math.round(duration * 10) / 10));
const playheadMax = computed(() => Math.max(0.1, Math.round(activeDuration.value * 100) / 100));

const trimStartX = computed(() => {
  if (previewSource !== 'source' || sliderMax.value <= 0) return 0;
  return Math.max(0, Math.min(1000, (trimStart / sliderMax.value) * 1000));
});

const trimSpanWidth = computed(() => {
  if (previewSource !== 'source' || sliderMax.value <= 0) return 1000;
  const endX = Math.max(0, Math.min(1000, (trimEnd / sliderMax.value) * 1000));
  return Math.max(4, endX - trimStartX.value);
});

const playheadX = computed(() => {
  if (playheadMax.value <= 0) return 0;
  return Math.max(0, Math.min(996, (currentTime.value / playheadMax.value) * 1000 - 2));
});

function togglePlayback(): void {
  const el = videoRef.value;
  if (!el) return;
  if (el.paused) {
    if (previewSource === 'source' && (el.currentTime < trimStart || el.currentTime >= trimEnd)) {
      el.currentTime = trimStart;
      currentTime.value = trimStart;
    }
    void el.play().catch(() => {
      // Ignore autoplay rejections cleanly.
    });
  } else {
    el.pause();
  }
}

function getCurrentPlayhead(): number {
  const el = videoRef.value;
  if (el && el.readyState > 0 && Number.isFinite(el.currentTime)) {
    return el.currentTime;
  }
  return currentTime.value;
}

function handleLoadedMetadata(): void {
  const el = videoRef.value;
  if (!el) return;
  if (previewSource === 'output' && Number.isFinite(el.duration) && el.duration > 0) {
    outputDuration.value = el.duration;
  }
}

function handleTimeUpdate(): void {
  const el = videoRef.value;
  if (!el) return;
  currentTime.value = el.currentTime;
  if (previewSource === 'source' && !el.paused && el.currentTime >= trimEnd) {
    if (loopTrimRange) {
      el.currentTime = trimStart;
      currentTime.value = trimStart;
    } else {
      el.pause();
      el.currentTime = trimEnd;
      currentTime.value = trimEnd;
    }
  }
}

function handlePlayheadScrub(val: number): void {
  const clamped = Math.max(0, Math.min(activeDuration.value, val));
  currentTime.value = clamped;
  const el = videoRef.value;
  if (el) {
    el.currentTime = clamped;
  }
}

function handleStartSlider(val: number): void {
  emit('update:trimStart', val);
  const el = videoRef.value;
  if (el && previewSource === 'source') {
    el.currentTime = val;
    currentTime.value = val;
  }
}

function handleEndSlider(val: number): void {
  emit('update:trimEnd', val);
  const el = videoRef.value;
  if (el && previewSource === 'source' && el.currentTime > val) {
    el.currentTime = val;
    currentTime.value = val;
  }
}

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

watch(
  () => activeSrc.value,
  () => {
    isPlaying.value = false;
    currentTime.value = 0;
    outputDuration.value = null;
  },
);

onBeforeUnmount(() => {
  releaseMediaElement();
});

defineExpose({
  togglePlayback,
  getCurrentPlayhead,
  releaseMediaElement,
});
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
          <SuiteButton variant="outline" compact shortcut="Space" :disabled @click="togglePlayback">
            {{ isPlaying ? 'Pause' : 'Play' }}
          </SuiteButton>
          <SuiteButton
            v-if="previewSource === 'source'"
            variant="ghost"
            compact
            shortcut="I"
            :disabled
            @click="emit('setIn', getCurrentPlayhead())"
          >
            Set In
          </SuiteButton>
          <SuiteButton
            v-if="previewSource === 'source'"
            variant="ghost"
            compact
            shortcut="O"
            :disabled
            @click="emit('setOut', getCurrentPlayhead())"
          >
            Set Out
          </SuiteButton>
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
          <rect :x="trimStartX" :width="trimSpanWidth" y="0" height="8" class="fill-accent/30" />
          <rect :x="playheadX" y="0" width="4" height="8" class="fill-accent" />
        </svg>

        <SuiteSlider
          :model-value="currentTime"
          label="Playhead"
          :min="0"
          :max="playheadMax"
          :step="0.05"
          :value-label="`${formatTimecode(currentTime)} / ${formatTimecode(activeDuration)}`"
          :disabled
          @update:model-value="handlePlayheadScrub"
        />
      </div>

      <div
        v-if="previewSource === 'source'"
        class="grid gap-3 border-t border-border pt-3 sm:grid-cols-2"
      >
        <SuiteSlider
          :model-value="trimStart"
          label="Trim start"
          :min="0"
          :max="sliderMax"
          :step="0.1"
          :value-label="formatTimecode(trimStart)"
          :disabled
          @update:model-value="handleStartSlider"
        />
        <SuiteSlider
          :model-value="trimEnd"
          label="Trim end"
          :min="0"
          :max="sliderMax"
          :step="0.1"
          :value-label="formatTimecode(trimEnd)"
          :disabled
          @update:model-value="handleEndSlider"
        />
      </div>
    </div>
  </div>
</template>
