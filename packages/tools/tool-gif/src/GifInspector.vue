<script setup lang="ts">
import { computed, ref } from 'vue';
import { SegmentedControl, SuiteSlider, SuiteSwitch } from '@suite/ui';
import {
  GIF_FPS_OPTIONS,
  GIF_PALETTE_OPTIONS,
  GIF_SPEED_OPTIONS,
  GIF_TARGET_WIDTH_OPTIONS,
  formatTimestamp,
  type GifFps,
  type GifPaletteSize,
  type GifPlaybackSpeed,
  type GifTargetWidth,
  type StillFrameFormat,
} from './gif-schedule.ts';

export type GifWorkbenchMode = 'gif' | 'frame';
export type FrameGrabScope = 'single' | 'multi';

const {
  mode,
  targetWidth,
  fps,
  paletteSize,
  speed,
  loopForever,
  outputWidth,
  outputHeight,
  estimatedFrames,
  outputDurationSeconds,
  frameScope,
  frameFormat,
  jpegQuality,
  multiFrameCount,
  disabled = false,
} = defineProps<{
  mode: GifWorkbenchMode;
  targetWidth: GifTargetWidth;
  fps: GifFps;
  paletteSize: GifPaletteSize;
  speed: GifPlaybackSpeed;
  loopForever: boolean;
  outputWidth: number;
  outputHeight: number;
  estimatedFrames: number;
  outputDurationSeconds: number;
  frameScope: FrameGrabScope;
  frameFormat: StillFrameFormat;
  jpegQuality: number;
  multiFrameCount: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:targetWidth': [value: GifTargetWidth];
  'update:fps': [value: GifFps];
  'update:paletteSize': [value: GifPaletteSize];
  'update:speed': [value: GifPlaybackSpeed];
  'update:loopForever': [value: boolean];
  'update:frameScope': [value: FrameGrabScope];
  'update:frameFormat': [value: StillFrameFormat];
  'update:jpegQuality': [value: number];
  'update:multiFrameCount': [value: number];
}>();

const advancedOpen = ref(false);

const widthOptions = GIF_TARGET_WIDTH_OPTIONS.map((w) => ({
  value: String(w),
  label: `${w}`,
}));

const fpsOptions = GIF_FPS_OPTIONS.map((rate) => ({
  value: String(rate),
  label: `${rate}`,
}));

const paletteOptions = GIF_PALETTE_OPTIONS.map((count) => ({
  value: String(count),
  label: `${count}`,
}));

const speedOptions = GIF_SPEED_OPTIONS.map((mult) => ({
  value: String(mult),
  label: `${mult}×`,
}));

const scopeOptions = [
  { value: 'single', label: 'Current frame' },
  { value: 'multi', label: 'Multi-frame' },
];

const formatOptions = [
  { value: 'png', label: 'PNG' },
  { value: 'jpeg', label: 'JPEG' },
];

const multiCountOptions = [
  { value: '3', label: '3' },
  { value: '5', label: '5' },
  { value: '8', label: '8' },
  { value: '12', label: '12' },
];

const advancedSummary = computed(
  () => `${paletteSize} colors · ${speed}× · ${loopForever ? 'Loop' : 'Once'}`,
);

function onWidthChange(val: string): void {
  const num = Number(val);
  if (num === 320 || num === 480 || num === 640 || num === 800) {
    emit('update:targetWidth', num);
  }
}

function onFpsChange(val: string): void {
  const num = Number(val);
  if (num === 5 || num === 8 || num === 10 || num === 12 || num === 15) {
    emit('update:fps', num);
  }
}

function onPaletteChange(val: string): void {
  const num = Number(val);
  if (num === 64 || num === 128 || num === 256) {
    emit('update:paletteSize', num);
  }
}

function onSpeedChange(val: string): void {
  const num = Number(val);
  if (num === 0.5 || num === 1 || num === 1.5 || num === 2) {
    emit('update:speed', num);
  }
}

function onScopeChange(val: string): void {
  if (val === 'single' || val === 'multi') {
    emit('update:frameScope', val);
  }
}

function onFormatChange(val: string): void {
  if (val === 'png' || val === 'jpeg') {
    emit('update:frameFormat', val);
  }
}

function onMultiCountChange(val: string): void {
  const num = Number(val);
  if (num === 3 || num === 5 || num === 8 || num === 12) {
    emit('update:multiFrameCount', num);
  }
}
</script>

<template>
  <div v-if="mode === 'gif'" class="space-y-4">
    <div class="space-y-1.5">
      <div class="flex items-center justify-between text-[11px] font-medium text-ink-secondary">
        <span>Width (px)</span>
        <span class="font-mono text-ink-muted tabular-nums">
          {{ outputWidth }}×{{ outputHeight }}
        </span>
      </div>
      <SegmentedControl
        :model-value="String(targetWidth)"
        :options="widthOptions"
        label="Target GIF width in pixels"
        compact
        @update:model-value="onWidthChange"
      />
    </div>

    <div class="space-y-1.5">
      <div class="flex items-center justify-between text-[11px] font-medium text-ink-secondary">
        <span>Frame rate (FPS)</span>
        <span class="font-mono text-ink-muted tabular-nums">{{ fps }} fps</span>
      </div>
      <SegmentedControl
        :model-value="String(fps)"
        :options="fpsOptions"
        label="GIF frame rate"
        compact
        @update:model-value="onFpsChange"
      />
    </div>

    <div class="rounded-md border border-border bg-surface-subtle/60 px-3 py-2 text-xs">
      <div class="flex items-center justify-between">
        <span class="text-ink-secondary">Estimated frames</span>
        <span class="font-mono font-medium text-ink tabular-nums">{{ estimatedFrames }}</span>
      </div>
      <div class="mt-1 flex items-center justify-between">
        <span class="text-ink-secondary">GIF playback</span>
        <span class="font-mono text-ink-muted tabular-nums">
          {{ formatTimestamp(outputDurationSeconds) }}
        </span>
      </div>
    </div>

    <div class="border-t border-border pt-3">
      <button
        type="button"
        class="flex min-h-10 w-full items-center justify-between rounded-md px-1 text-left text-xs text-ink-secondary hover:text-ink cursor-pointer md:min-h-7"
        :aria-expanded="advancedOpen"
        @click="advancedOpen = !advancedOpen"
      >
        <span class="font-medium">Advanced ({{ advancedSummary }})</span>
        <span class="font-mono text-ink-muted" aria-hidden="true">
          {{ advancedOpen ? '▾' : '▸' }}
        </span>
      </button>

      <div v-if="advancedOpen" class="mt-3 space-y-3.5">
        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Color palette</span>
          <SegmentedControl
            :model-value="String(paletteSize)"
            :options="paletteOptions"
            label="GIF color palette size"
            compact
            @update:model-value="onPaletteChange"
          />
        </div>

        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Playback speed</span>
          <SegmentedControl
            :model-value="String(speed)"
            :options="speedOptions"
            label="GIF playback speed"
            compact
            @update:model-value="onSpeedChange"
          />
        </div>

        <SuiteSwitch
          :model-value="loopForever"
          label="Loop forever"
          description="Disable to play once and stop on the last frame."
          :disabled
          @update:model-value="(val) => emit('update:loopForever', val)"
        />
      </div>
    </div>
  </div>

  <div v-else class="space-y-4">
    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Capture mode</span>
      <SegmentedControl
        :model-value="frameScope"
        :options="scopeOptions"
        label="Still frame capture mode"
        compact
        @update:model-value="onScopeChange"
      />
    </div>

    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Image format</span>
      <SegmentedControl
        :model-value="frameFormat"
        :options="formatOptions"
        label="Still frame image format"
        compact
        @update:model-value="onFormatChange"
      />
    </div>

    <SuiteSlider
      v-if="frameFormat === 'jpeg'"
      :model-value="jpegQuality"
      label="JPEG quality"
      :min="50"
      :max="100"
      :step="5"
      :value-label="`${jpegQuality}%`"
      :disabled
      @update:model-value="(val) => emit('update:jpegQuality', val)"
    />

    <div v-if="frameScope === 'multi'" class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">
        Frames across trimmed clip
      </span>
      <SegmentedControl
        :model-value="String(multiFrameCount)"
        :options="multiCountOptions"
        label="Number of still frames to extract"
        compact
        @update:model-value="onMultiCountChange"
      />
    </div>

    <p
      class="rounded-md border border-border bg-surface-subtle/60 px-3 py-2 text-xs text-ink-secondary"
    >
      Captures full native resolution via Canvas — automatically stripping all GPS, QuickTime device
      tags, and EXIF metadata.
    </p>
  </div>
</template>
