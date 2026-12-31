<script setup lang="ts">
import {
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  UiSlider,
  type SegmentedOption,
} from '@tools/ui';
import type { ScanFilterMode, ScanPagePreset } from './homography.ts';
import type { ScanWorkbench } from './useScanWorkbench.ts';

const { wb } = defineProps<{ wb: ScanWorkbench }>();

const toOpts = (...pairs: [string, string][]): readonly SegmentedOption[] =>
  pairs.map(([value, label]) => ({ value, label }));

const FILTER_OPTIONS: readonly (readonly [ScanFilterMode, string])[] = [
  ['bw', 'Document B&W'],
  ['grayscale', 'Clean Grayscale'],
  ['color', 'Enhanced Color'],
  ['original', 'Original'],
];
const ASPECT_PRESETS: readonly (readonly [ScanPagePreset, string])[] = [
  ['auto', 'Auto'],
  ['a4', 'A4'],
  ['letter', 'US Letter'],
  ['receipt', 'Receipt'],
  ['id-card', 'ID Card'],
];
const EXPORT_FORMAT_OPTIONS = toOpts(['pdf', 'PDF'], ['jpeg', 'JPEG'], ['png', 'PNG']);
const PDF_SIZE_OPTIONS = toOpts(['a4', 'A4'], ['letter', 'Letter'], ['fit', 'Fit']);

const radioCls = (active: boolean): string =>
  active
    ? 'border-border-strong bg-surface-subtle text-ink shadow-2xs'
    : 'border-border bg-canvas text-ink-secondary hover:border-border-strong hover:text-ink';
</script>

<template>
  <InspectorPanel
    title="Scan settings"
    :mobile-open="wb.mobileInspectorOpen.value"
    collapsible
    @update:mobile-open="wb.mobileInspectorOpen.value = $event"
  >
    <div>
      <p class="mb-1.5 text-[11px] font-medium text-ink-secondary">Scan filter</p>
      <div role="radiogroup" aria-label="Scan filter" class="grid grid-cols-2 gap-1.5">
        <button
          v-for="[value, label] in FILTER_OPTIONS"
          :key="value"
          type="button"
          role="radio"
          :aria-checked="wb.filterMode.value === value"
          :disabled="wb.processing.value"
          class="min-h-11 rounded-md border px-2 py-1.5 text-center text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 md:min-h-8"
          :class="radioCls(wb.filterMode.value === value)"
          @click="wb.filterMode.value = value"
        >
          {{ label }}
        </button>
      </div>
    </div>

    <div>
      <p class="mb-1.5 text-[11px] font-medium text-ink-secondary">Export format</p>
      <SegmentedControl
        :model-value="wb.exportFormat.value"
        :options="EXPORT_FORMAT_OPTIONS"
        label="Export format"
        @update:model-value="
          (v) => (v === 'pdf' || v === 'jpeg' || v === 'png') && (wb.exportFormat.value = v)
        "
      />
    </div>

    <InspectorDisclosure label="Advanced" summary="Page ratio, contrast">
      <div>
        <p class="mb-1.5 text-[11px] font-medium text-ink-secondary">Page ratio</p>
        <div role="radiogroup" aria-label="Page ratio preset" class="grid grid-cols-2 gap-1.5">
          <button
            v-for="[value, label] in ASPECT_PRESETS"
            :key="value"
            type="button"
            role="radio"
            :aria-checked="wb.pagePreset.value === value"
            :disabled="wb.processing.value"
            class="min-h-11 rounded-md border px-2 py-1.5 text-center text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 md:min-h-8"
            :class="radioCls(wb.pagePreset.value === value)"
            @click="wb.pagePreset.value = value"
          >
            {{ label }}
          </button>
        </div>
      </div>

      <div v-if="wb.exportFormat.value === 'pdf'">
        <p class="mb-1.5 text-[11px] font-medium text-ink-secondary">PDF page size</p>
        <SegmentedControl
          :model-value="wb.pdfPageSize.value"
          :options="PDF_SIZE_OPTIONS"
          label="PDF page size"
          @update:model-value="
            (v) => (v === 'a4' || v === 'letter' || v === 'fit') && (wb.pdfPageSize.value = v)
          "
        />
      </div>

      <UiSlider
        v-if="wb.filterMode.value !== 'original'"
        :model-value="wb.contrast.value"
        label="Filter strength"
        :min="10"
        :max="90"
        :step="5"
        :value-label="`${wb.contrast.value}%`"
        :disabled="wb.processing.value"
        @update:model-value="wb.contrast.value = $event"
      />

      <UiSlider
        v-if="wb.exportFormat.value !== 'png'"
        :model-value="wb.jpegQuality.value"
        label="JPEG quality"
        :min="60"
        :max="96"
        :step="2"
        :value-label="`${wb.jpegQuality.value}%`"
        :disabled="wb.processing.value"
        @update:model-value="wb.jpegQuality.value = $event"
      />
    </InspectorDisclosure>

    <p class="text-[11px] leading-relaxed text-ink-muted">
      Photo location and document metadata are stripped automatically on export.
    </p>
  </InspectorPanel>
</template>
