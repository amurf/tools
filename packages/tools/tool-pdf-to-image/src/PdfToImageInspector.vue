<script setup lang="ts">
import { computed } from 'vue';
import {
  FileDropzone,
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  SuiteButton,
  SuiteInput,
  SuiteSlider,
  SuiteSwitch,
  type SegmentedOption,
} from '@suite/ui';
import type { PageRenderDimensions, PdfImageFormat, PdfRenderDpi } from './pdf-to-image-utils.ts';

const {
  mobileOpen,
  format,
  dpi,
  quality,
  transparentBackground,
  rangeText,
  rangeError = '',
  activePageNumber,
  activeDimensions,
  selectedCount,
  totalPages,
  disabled = false,
} = defineProps<{
  mobileOpen: boolean;
  format: PdfImageFormat;
  dpi: PdfRenderDpi;
  quality: number;
  transparentBackground: boolean;
  rangeText: string;
  rangeError?: string;
  activePageNumber: number;
  activeDimensions: PageRenderDimensions | null;
  selectedCount: number;
  totalPages: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:mobileOpen': [open: boolean];
  'update:format': [format: PdfImageFormat];
  'update:dpi': [dpi: PdfRenderDpi];
  'update:quality': [quality: number];
  'update:transparentBackground': [transparent: boolean];
  'update:rangeText': [range: string];
  applyRange: [];
  selectAll: [];
  clearSelection: [];
  replaceFile: [files: File[]];
}>();

const formatOptions = computed<readonly SegmentedOption[]>(() => [
  { value: 'png', label: 'PNG', disabled },
  { value: 'jpeg', label: 'JPEG', disabled },
  { value: 'webp', label: 'WebP', disabled },
]);

const dpiOptions = computed<readonly SegmentedOption[]>(() => [
  { value: '150', label: '150 DPI', disabled },
  { value: '200', label: '200 DPI', disabled },
  { value: '300', label: '300 DPI', disabled },
]);

const dpiString = computed<string>(() => String(dpi));

const dpiPresetCaption = computed<string>(() => {
  if (dpi === 150) return 'Web';
  if (dpi === 200) return 'Print';
  return 'High';
});

const advancedSummary = computed<string>(() => {
  const selectionSummary = `${selectedCount}/${totalPages} selected`;
  return format !== 'jpeg' && transparentBackground
    ? `${selectedCount}/${totalPages} · Transparent`
    : selectionSummary;
});

function onFormatChange(next: string): void {
  if (next === 'png' || next === 'jpeg' || next === 'webp') {
    emit('update:format', next);
  }
}

function onDpiChange(next: string): void {
  if (next === '150') emit('update:dpi', 150);
  else if (next === '200') emit('update:dpi', 200);
  else if (next === '300') emit('update:dpi', 300);
}
</script>

<template>
  <InspectorPanel
    :mobile-open
    title="Output options"
    collapsible
    @update:mobile-open="emit('update:mobileOpen', $event)"
  >
    <!-- Output Format -->
    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Output format</span>
      <SegmentedControl
        :model-value="format"
        :options="formatOptions"
        label="Output image format"
        @update:model-value="onFormatChange"
      />
      <p class="text-[11px] leading-relaxed text-ink-muted">
        <template v-if="format === 'png'">Lossless PNG for crisp text and diagrams.</template>
        <template v-else-if="format === 'jpeg'">
          Compact JPEG with opaque white page backdrop.
        </template>
        <template v-else>Modern WebP encoded locally via WASM (Safari-safe).</template>
      </p>
    </div>

    <!-- Quality Slider (JPEG & WebP) -->
    <SuiteSlider
      v-if="format !== 'png'"
      :model-value="quality"
      label="Quality"
      :min="40"
      :max="100"
      :step="1"
      :value-label="`${quality}%`"
      :disabled
      @update:model-value="emit('update:quality', $event)"
    />

    <!-- Resolution Presets -->
    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-medium text-ink-secondary">Resolution</span>
        <span class="font-mono text-[11px] text-ink-muted">{{ dpiPresetCaption }}</span>
      </div>
      <SegmentedControl
        :model-value="dpiString"
        :options="dpiOptions"
        label="Resolution preset"
        @update:model-value="onDpiChange"
      />
      <p v-if="activeDimensions" class="font-mono text-[11px] text-ink-secondary tabular-nums">
        Page {{ activePageNumber }}: {{ activeDimensions.width }} × {{ activeDimensions.height }} px
      </p>
      <p
        v-if="activeDimensions?.wasClamped"
        class="text-[11px] leading-relaxed text-warning tabular-nums"
      >
        Clamped to ≤ 16 MP for mobile memory (~{{ activeDimensions.effectiveDpi }} DPI).
      </p>
    </div>

    <!-- Secondary Options: Transparent background + Page range -->
    <InspectorDisclosure label="Advanced" :summary="advancedSummary">
      <SuiteSwitch
        v-if="format !== 'jpeg'"
        :model-value="transparentBackground"
        label="Transparent background"
        description="Off uses a white paper backdrop."
        :disabled
        @update:model-value="emit('update:transparentBackground', $event)"
      />

      <form class="space-y-1.5" @submit.prevent="emit('applyRange')">
        <SuiteInput
          :model-value="rangeText"
          label="Page range"
          placeholder="e.g. 1-3, 5"
          monospace
          :disabled
          @update:model-value="emit('update:rangeText', $event)"
        >
          <template #label-action>
            <button
              type="submit"
              :disabled
              class="inline-flex min-h-11 min-w-11 items-center justify-center rounded px-2 text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:opacity-40 md:min-h-7 md:min-w-0 md:px-1.5 md:text-[11px]"
            >
              Apply
            </button>
          </template>
        </SuiteInput>
        <p v-if="rangeError" role="alert" class="text-[11px] text-danger">
          {{ rangeError }}
        </p>
      </form>

      <div class="flex gap-1.5">
        <SuiteButton
          variant="outline"
          compact
          class="flex-1"
          :disabled="disabled || selectedCount === totalPages"
          @click="emit('selectAll')"
        >
          Select all
        </SuiteButton>
        <SuiteButton
          variant="outline"
          compact
          class="flex-1"
          :disabled="disabled || selectedCount === 0"
          @click="emit('clearSelection')"
        >
          Clear
        </SuiteButton>
      </div>
    </InspectorDisclosure>

    <!-- Replace PDF -->
    <div class="border-t border-border pt-3">
      <FileDropzone
        title="Convert another PDF"
        accept=".pdf,application/pdf"
        compact
        button-label="Replace PDF"
        :disabled
        @files="emit('replaceFile', $event)"
      />
    </div>
  </InspectorPanel>
</template>
