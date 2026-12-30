<script setup lang="ts">
import { computed } from 'vue';
import { InspectorDisclosure, SegmentedControl, UiSlider, UiSwitch } from '@tools/ui';
import {
  GIF_FPS_OPTIONS,
  GIF_PALETTE_OPTIONS,
  GIF_SPEED_OPTIONS,
  GIF_TARGET_WIDTH_OPTIONS,
  formatTimestamp,
  type StillFrameFormat,
} from './gif-schedule.ts';
import type { FrameGrabScope, GifSettings, GifWorkbenchMode } from './useGifWorkbench.ts';

export type { FrameGrabScope, GifWorkbenchMode };

const {
  mode,
  settings,
  outputWidth,
  outputHeight,
  estimatedFrames,
  outputDurationSeconds,
  disabled = false,
} = defineProps<{
  mode: GifWorkbenchMode;
  settings: GifSettings;
  outputWidth: number;
  outputHeight: number;
  estimatedFrames: number;
  outputDurationSeconds: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{ patch: [value: Partial<GifSettings>] }>();

const MULTI_COUNTS = [3, 5, 8, 12] as const;
const FRAME_SCOPES: readonly FrameGrabScope[] = ['single', 'multi'];
const FRAME_FORMATS: readonly StillFrameFormat[] = ['png', 'jpeg'];
const toOpts = (vals: readonly (string | number)[], suffix = '') =>
  vals.map((v) => ({ value: String(v), label: `${v}${suffix}` }));

const WIDTH_OPTS = toOpts(GIF_TARGET_WIDTH_OPTIONS);
const FPS_OPTS = toOpts(GIF_FPS_OPTIONS);
const PALETTE_OPTS = toOpts(GIF_PALETTE_OPTIONS);
const SPEED_OPTS = toOpts(GIF_SPEED_OPTIONS, '×');
const MULTI_OPTS = toOpts(MULTI_COUNTS);
const SCOPE_OPTS = [
  { value: 'single', label: 'Current frame' },
  { value: 'multi', label: 'Multi-frame' },
];
const FORMAT_OPTS = [
  { value: 'png', label: 'PNG' },
  { value: 'jpeg', label: 'JPEG' },
];

const advancedSummary = computed(
  () =>
    `${settings.paletteSize} colors · ${settings.speed}× · ${settings.loopForever ? 'Loop' : 'Once'}`,
);

function patchPick<K extends keyof GifSettings>(
  key: K,
  allowed: readonly GifSettings[K][],
  val: string,
): void {
  const match = allowed.find((item) => String(item) === val);
  if (match !== undefined) emit('patch', { [key]: match });
}
</script>

<template>
  <div v-if="mode === 'gif'" class="space-y-4">
    <div class="space-y-1.5">
      <div class="flex items-center justify-between text-[11px] font-medium text-ink-secondary">
        <span>Width (px)</span>
        <span class="font-mono text-ink-muted tabular-nums"
          >{{ outputWidth }}×{{ outputHeight }}</span
        >
      </div>
      <SegmentedControl
        :model-value="String(settings.targetWidth)"
        :options="WIDTH_OPTS"
        label="Target GIF width in pixels"
        @update:model-value="patchPick('targetWidth', GIF_TARGET_WIDTH_OPTIONS, $event)"
      />
    </div>

    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Frame rate (FPS)</span>
      <SegmentedControl
        :model-value="String(settings.fps)"
        :options="FPS_OPTS"
        label="GIF frame rate"
        @update:model-value="patchPick('fps', GIF_FPS_OPTIONS, $event)"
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

    <InspectorDisclosure label="Advanced" :summary="advancedSummary">
      <div class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">Color palette</span>
        <SegmentedControl
          :model-value="String(settings.paletteSize)"
          :options="PALETTE_OPTS"
          label="GIF color palette size"
          @update:model-value="patchPick('paletteSize', GIF_PALETTE_OPTIONS, $event)"
        />
      </div>
      <div class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">Playback speed</span>
        <SegmentedControl
          :model-value="String(settings.speed)"
          :options="SPEED_OPTS"
          label="GIF playback speed"
          @update:model-value="patchPick('speed', GIF_SPEED_OPTIONS, $event)"
        />
      </div>
      <UiSwitch
        :model-value="settings.loopForever"
        label="Loop forever"
        description="Disable to play once and stop on the last frame."
        :disabled
        @update:model-value="emit('patch', { loopForever: $event })"
      />
    </InspectorDisclosure>
  </div>

  <div v-else class="space-y-4">
    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Capture mode</span>
      <SegmentedControl
        :model-value="settings.frameScope"
        :options="SCOPE_OPTS"
        label="Still frame capture mode"
        @update:model-value="patchPick('frameScope', FRAME_SCOPES, $event)"
      />
    </div>
    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Image format</span>
      <SegmentedControl
        :model-value="settings.frameFormat"
        :options="FORMAT_OPTS"
        label="Still frame image format"
        @update:model-value="patchPick('frameFormat', FRAME_FORMATS, $event)"
      />
    </div>
    <UiSlider
      v-if="settings.frameFormat === 'jpeg'"
      :model-value="settings.jpegQuality"
      label="JPEG quality"
      :min="50"
      :max="100"
      :step="5"
      :value-label="`${settings.jpegQuality}%`"
      :disabled
      @update:model-value="emit('patch', { jpegQuality: $event })"
    />
    <div v-if="settings.frameScope === 'multi'" class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">
        Frames across trimmed clip
      </span>
      <SegmentedControl
        :model-value="String(settings.multiFrameCount)"
        :options="MULTI_OPTS"
        label="Number of still frames to extract"
        @update:model-value="patchPick('multiFrameCount', MULTI_COUNTS, $event)"
      />
    </div>
    <p
      class="rounded-md border border-border bg-surface-subtle/60 px-3 py-2 text-xs text-ink-secondary"
    >
      Captures at full video resolution and strips all location and device metadata.
    </p>
  </div>
</template>
