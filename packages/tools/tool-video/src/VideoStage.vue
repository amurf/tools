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

const activeSrc = computed(() =>
  previewSource === 'output' && exportedUrl ? exportedUrl : sourceUrl,
);

const trimmedDuration = computed(() => Math.max(0, trimEnd - trimStart));
const sliderMax = computed(() => Math.max(0.1, Math.round(duration * 10) / 10));

function togglePlayback(): void {
  const el = videoRef.value;
  if (!el) return;
  if (el.paused) {
    if (previewSource === 'source' && (el.currentTime < trimStart || el.currentTime >= trimEnd)) {
      el.currentTime = trimStart;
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
  return el && Number.isFinite(el.currentTime) ? el.currentTime : currentTime.value;
}

function handleTimeUpdate(): void {
  const el = videoRef.value;
  if (!el) return;
  currentTime.value = el.currentTime;
  if (previewSource === 'source' && !el.paused && el.currentTime >= trimEnd) {
    if (loopTrimRange) {
      el.currentTime = trimStart;
    } else {
      el.pause();
      el.currentTime = trimEnd;
    }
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
}

watch(
  () => activeSrc.value,
  () => {
    isPlaying.value = false;
    currentTime.value = 0;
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
  <div class="flex min-h-0 flex-1 flex-col gap-3">
    <div
      class="relative flex min-h-56 flex-1 items-center justify-center overflow-hidden rounded-lg border border-border bg-surface-subtle p-2 sm:min-h-80"
    >
      <video
        ref="videoRef"
        :src="activeSrc"
        :muted="previewSource === 'source' ? muteAudio : false"
        preload="metadata"
        playsinline
        controls
        class="max-h-[52dvh] w-full rounded object-contain"
        @play="isPlaying = true"
        @pause="isPlaying = false"
        @ended="isPlaying = false"
        @timeupdate="handleTimeUpdate"
      />
    </div>

    <div class="rounded-lg border border-border bg-surface p-3 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <SuiteButton variant="outline" compact shortcut="Space" :disabled @click="togglePlayback">
            {{ isPlaying ? 'Pause' : 'Play' }}
          </SuiteButton>
          <SuiteButton
            v-if="previewSource === 'source'"
            variant="outline"
            compact
            shortcut="I"
            :disabled
            @click="emit('setIn', getCurrentPlayhead())"
          >
            Set In
          </SuiteButton>
          <SuiteButton
            v-if="previewSource === 'source'"
            variant="outline"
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
            Compressed preview · {{ formatTimecode(trimmedDuration) }}
          </span>
          <span v-else>
            {{ formatTimecode(trimStart) }} – {{ formatTimecode(trimEnd) }} ·
            <strong class="font-medium text-ink">{{ formatTimecode(trimmedDuration) }}</strong>
          </span>
        </p>
      </div>

      <div v-if="previewSource === 'source'" class="grid gap-3 sm:grid-cols-2">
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
