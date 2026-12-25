<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  FileDropzone,
  SegmentedControl,
  SuiteInput,
  SuiteSlider,
  SuiteSwitch,
  type SegmentedOption,
} from '@suite/ui';
import { parseHexColor, type BgBackdropPreset, type BgOutputFormat } from './matte-math.ts';

const {
  backdrop,
  customHex,
  format,
  threshold,
  feather,
  autoTrim,
  trimPadding,
  exportQuality,
  disabled = false,
} = defineProps<{
  backdrop: BgBackdropPreset;
  customHex: string;
  format: BgOutputFormat;
  threshold: number;
  feather: number;
  autoTrim: boolean;
  trimPadding: number;
  exportQuality: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:backdrop': [value: BgBackdropPreset];
  'update:customHex': [value: string];
  'update:format': [value: BgOutputFormat];
  'update:threshold': [value: number];
  'update:feather': [value: number];
  'update:autoTrim': [value: boolean];
  'update:trimPadding': [value: number];
  'update:exportQuality': [value: number];
  replaceFile: [files: File[]];
}>();

const showAdvanced = ref(false);

const primaryBackdropOptions: readonly SegmentedOption[] = [
  { value: 'transparent', label: 'Transparent' },
  { value: 'white', label: 'White' },
];

const extraBackdropOptions: readonly SegmentedOption[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'custom', label: 'Custom' },
];

const formatOptions = computed<readonly SegmentedOption[]>(() => [
  { value: 'png', label: 'PNG' },
  { value: 'webp', label: 'WebP' },
  { value: 'jpeg', label: 'JPEG', disabled: backdrop === 'transparent' },
]);

const customHexValid = computed(() => parseHexColor(customHex) !== null);

function handleBackdropSelect(next: string): void {
  if (
    next === 'transparent' ||
    next === 'white' ||
    next === 'light' ||
    next === 'dark' ||
    next === 'custom'
  ) {
    emit('update:backdrop', next);
  }
}

function handleFormatSelect(next: string): void {
  if (next === 'png' || next === 'webp' || next === 'jpeg') {
    emit('update:format', next);
  }
}
</script>

<template>
  <div class="space-y-2 py-2.5">
    <span class="block text-[11px] font-medium text-ink-secondary">Backdrop</span>
    <SegmentedControl
      :model-value="backdrop"
      :options="primaryBackdropOptions"
      label="Primary backdrop"
      @update:model-value="handleBackdropSelect"
    />
    <SegmentedControl
      :model-value="backdrop"
      :options="extraBackdropOptions"
      label="Solid backdrop presets"
      @update:model-value="handleBackdropSelect"
    />
    <div v-if="backdrop === 'custom'" class="pt-1">
      <SuiteInput
        :model-value="customHex"
        label="Custom hex color"
        placeholder="#3B82F6"
        monospace
        :disabled
        :hint="customHexValid ? 'Solid hex fill (e.g. #FFFFFF)' : 'Enter #RGB or #RRGGBB'"
        @update:model-value="emit('update:customHex', $event)"
      />
    </div>
  </div>

  <div class="space-y-3 py-2.5">
    <SuiteSlider
      :model-value="threshold"
      label="Mask threshold"
      :min="5"
      :max="95"
      :step="1"
      :value-label="`${threshold}%`"
      :disabled
      @update:model-value="emit('update:threshold', $event)"
    />
    <SuiteSlider
      :model-value="feather"
      label="Edge feather"
      :min="0"
      :max="16"
      :step="1"
      :value-label="`${feather} px`"
      :disabled
      @update:model-value="emit('update:feather', $event)"
    />
  </div>

  <div class="py-2.5">
    <SuiteSwitch
      :model-value="autoTrim"
      label="Auto-trim margin"
      description="Tightly crop transparent edges around subject"
      :disabled
      @update:model-value="emit('update:autoTrim', $event)"
    />
  </div>

  <div class="space-y-1.5 py-2.5">
    <span class="block text-[11px] font-medium text-ink-secondary">Export format</span>
    <SegmentedControl
      :model-value="format"
      :options="formatOptions"
      label="Export format"
      @update:model-value="handleFormatSelect"
    />
  </div>

  <div class="py-2">
    <button
      type="button"
      :aria-expanded="showAdvanced"
      class="flex w-full items-center justify-between py-1 text-xs text-ink-secondary hover:text-ink cursor-pointer"
      @click="showAdvanced = !showAdvanced"
    >
      <span>Advanced (padding, quality)</span>
      <span class="font-mono text-[11px] text-ink-muted" aria-hidden="true">
        {{ showAdvanced ? '▾' : '▸' }}
      </span>
    </button>

    <div v-if="showAdvanced" class="mt-2.5 space-y-3">
      <SuiteSlider
        :model-value="trimPadding"
        label="Trim padding"
        :min="0"
        :max="64"
        :step="2"
        :value-label="`${trimPadding} px`"
        :disabled="disabled || !autoTrim"
        @update:model-value="emit('update:trimPadding', $event)"
      />
      <SuiteSlider
        :model-value="exportQuality"
        label="JPEG / WebP quality"
        :min="50"
        :max="100"
        :step="1"
        :value-label="`${exportQuality}%`"
        :disabled="disabled || format === 'png'"
        @update:model-value="emit('update:exportQuality', $event)"
      />
    </div>
  </div>

  <div class="py-2.5">
    <FileDropzone
      title="Try another image"
      accept="image/jpeg,image/png,image/webp"
      compact
      button-label="Replace image"
      :disabled
      @files="emit('replaceFile', $event)"
    />
    <p class="mt-2.5 text-[11px] leading-relaxed text-ink-muted">
      EXIF &amp; GPS metadata are stripped automatically on export.
    </p>
  </div>
</template>
