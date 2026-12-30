<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  FileDropzone,
  InspectorDisclosure,
  SegmentedControl,
  UiInput,
  UiSlider,
  UiSwitch,
  type SegmentedOption,
} from '@tools/ui';
import { parseHexColor, type BgBackdropPreset, type BgOutputFormat } from './matte-math.ts';
import type { BgWorkbenchController } from './useBgWorkbench.ts';

const { wb } = defineProps<{ wb: BgWorkbenchController }>();
const showAdvanced = ref(false);

const BACKDROP_OPTIONS: readonly SegmentedOption[] = [
  { value: 'transparent', label: 'Transparent' },
  { value: 'white', label: 'White' },
  { value: 'dark', label: 'Dark' },
  { value: 'custom', label: 'Custom' },
];
const MATTE_SLIDERS = [
  [wb.threshold, 'Mask threshold', 5, 95, '%'],
  [wb.feather, 'Edge feather', 0, 16, ' px'],
] as const;

const formatOptions = computed<readonly SegmentedOption[]>(() => [
  { value: 'png', label: 'PNG' },
  { value: 'webp', label: 'WebP' },
  { value: 'jpeg', label: 'JPEG', disabled: wb.backdrop.value === 'transparent' },
]);
const customHexValid = computed(() => parseHexColor(wb.customHex.value) !== null);

const isBackdrop = (v: string): v is BgBackdropPreset =>
  v === 'transparent' || v === 'white' || v === 'dark' || v === 'custom';
const isFormat = (v: string): v is BgOutputFormat => v === 'png' || v === 'webp' || v === 'jpeg';
</script>

<template>
  <div class="space-y-2">
    <span class="block text-[11px] font-medium text-ink-secondary">Backdrop</span>
    <SegmentedControl
      :model-value="wb.backdrop.value"
      :options="BACKDROP_OPTIONS"
      label="Backdrop"
      @update:model-value="if (isBackdrop($event)) wb.handleBackdropUpdate($event);"
    />
    <UiInput
      v-if="wb.backdrop.value === 'custom'"
      v-model="wb.customHex.value"
      label="Custom hex color"
      placeholder="#3B82F6"
      monospace
      :disabled="wb.busy.value"
      :hint="customHexValid ? 'Solid hex fill (e.g. #FFFFFF)' : 'Enter #RGB or #RRGGBB'"
    />
  </div>

  <div class="space-y-3">
    <UiSlider
      v-for="[model, label, min, max, unit] in MATTE_SLIDERS"
      :key="label"
      v-model="model.value"
      :label
      :min
      :max
      :step="1"
      :value-label="`${model.value}${unit}`"
      :disabled="wb.busy.value"
    />
  </div>

  <div class="space-y-1.5">
    <span class="block text-[11px] font-medium text-ink-secondary">Export format</span>
    <SegmentedControl
      :model-value="wb.format.value"
      :options="formatOptions"
      label="Export format"
      @update:model-value="if (isFormat($event)) wb.format.value = $event;"
    />
  </div>

  <InspectorDisclosure v-model="showAdvanced" label="Advanced" summary="trim, quality">
    <UiSwitch
      v-model="wb.autoTrim.value"
      label="Auto-trim margin"
      description="Tightly crop transparent edges around subject"
      :disabled="wb.busy.value"
    />
    <UiSlider
      v-if="wb.autoTrim.value"
      v-model="wb.trimPadding.value"
      label="Trim padding"
      :min="0"
      :max="64"
      :step="2"
      :value-label="`${wb.trimPadding.value} px`"
      :disabled="wb.busy.value"
    />
    <UiSlider
      v-if="wb.format.value !== 'png'"
      v-model="wb.exportQuality.value"
      label="JPEG / WebP quality"
      :min="50"
      :max="100"
      :step="1"
      :value-label="`${wb.exportQuality.value}%`"
      :disabled="wb.busy.value"
    />
  </InspectorDisclosure>

  <div class="border-t border-border pt-3">
    <FileDropzone
      title="Try another image"
      accept="image/jpeg,image/png,image/webp"
      compact
      button-label="Replace image"
      :disabled="wb.busy.value"
      @files="wb.handleFilesPicked"
    />
    <p class="mt-2.5 text-[11px] leading-relaxed text-ink-muted">
      EXIF &amp; GPS metadata are stripped automatically on export.
    </p>
  </div>
</template>
