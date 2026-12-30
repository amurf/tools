<script setup lang="ts">
import { computed } from 'vue';
import {
  FileDropzone,
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  UiButton,
  UiSlider,
  type SegmentedOption,
} from '@tools/ui';
import type { SeamTrim, StitchLayoutMode } from './stitch-layout.ts';
import type { StitchSettings } from './useStitchWorkbench.ts';

const {
  mobileOpen,
  settings,
  imageCount,
  activeSeamIndex,
  activeSeam,
  maxSeamOverlapPx,
  detectingOverlap = false,
  disabled = false,
} = defineProps<{
  mobileOpen: boolean;
  settings: StitchSettings;
  imageCount: number;
  activeSeamIndex: number;
  activeSeam: SeamTrim;
  maxSeamOverlapPx: number;
  detectingOverlap?: boolean;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:mobileOpen': [open: boolean];
  patchSettings: [patch: Partial<StitchSettings>];
  updateSeam: [patch: Partial<SeamTrim>];
  autoDetectOverlap: [];
  resetSeam: [];
  addFiles: [files: File[]];
}>();

const MODE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'vertical', label: 'Vertical' },
  { value: 'horizontal', label: 'Row' },
  { value: 'grid', label: 'Grid' },
  { value: 'id-sheet', label: 'ID Sheet' },
];
const GRID_COL_OPTIONS: readonly SegmentedOption[] = [
  { value: '2', label: '2 × N' },
  { value: '3', label: '3 × N' },
];
const PAPER_OPTIONS: readonly SegmentedOption[] = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'US Letter' },
];
const ID_SIZING_OPTIONS: readonly SegmentedOption[] = [
  { value: 'iso-id1', label: 'ISO ID-1' },
  { value: 'fit-width', label: 'Fit Width' },
];
const FORMAT_OPTIONS: readonly SegmentedOption[] = [
  { value: 'png', label: 'PNG' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'pdf', label: 'PDF' },
];
const PDF_PAGE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
  { value: 'match-canvas', label: 'Canvas' },
];
const EDGE_TRIMS = [
  { key: 'topTrimPx', label: 'Top trim (status bar)' },
  { key: 'bottomTrimPx', label: 'Bottom trim (footer)' },
] as const;
const MODE_CAPTIONS: Readonly<Record<StitchLayoutMode, string>> = {
  vertical: 'Stack screenshots vertically with normalized width and seam trim.',
  horizontal: 'Place images side-by-side with matched height.',
  grid: 'Balanced uniform-cell photo grid with configurable spacing.',
  'id-sheet': 'Center front & back ID cards on a print-ready white sheet (85.6 × 53.98 mm).',
};

const backgroundOptions = computed<readonly SegmentedOption[]>(() => [
  { value: 'white', label: 'White' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  {
    value: 'transparent',
    label: 'None',
    disabled: settings.exportFormat !== 'png' || settings.mode === 'id-sheet',
  },
]);

const seamSliderMax = computed(() => Math.max(40, maxSeamOverlapPx, activeSeam.overlapPx));
const seamEdgeMax = computed(() => Math.max(40, Math.min(400, maxSeamOverlapPx)));
const hasVerticalSeamTrim = computed(() => settings.mode === 'vertical' && imageCount >= 2);
const advancedSummary = computed(() => {
  const parts: string[] = [];
  if (hasVerticalSeamTrim.value && (activeSeam.topTrimPx > 0 || activeSeam.bottomTrimPx > 0)) {
    parts.push(`Trim ${activeSeam.topTrimPx}/${activeSeam.bottomTrimPx}`);
  }
  parts.push(`Margin ${settings.marginPx} px`);
  if (settings.mode !== 'id-sheet') parts.push(settings.background);
  return parts.join(' · ');
});

function setField(field: string, v: string): void {
  if (
    field === 'mode' &&
    (v === 'vertical' || v === 'horizontal' || v === 'grid' || v === 'id-sheet')
  ) {
    emit('patchSettings', { mode: v });
  } else if (field === 'gridColumns' && (v === '2' || v === '3')) {
    emit('patchSettings', { gridColumns: v === '2' ? 2 : 3 });
  } else if (field === 'idSheetPaper' && (v === 'a4' || v === 'letter')) {
    emit('patchSettings', { idSheetPaper: v });
  } else if (field === 'idSheetSizing' && (v === 'iso-id1' || v === 'fit-width')) {
    emit('patchSettings', { idSheetSizing: v });
  } else if (field === 'exportFormat' && (v === 'png' || v === 'jpeg' || v === 'pdf')) {
    emit('patchSettings', { exportFormat: v });
  } else if (field === 'pdfPageSize' && (v === 'a4' || v === 'letter' || v === 'match-canvas')) {
    emit('patchSettings', { pdfPageSize: v });
  } else if (
    field === 'background' &&
    (v === 'white' || v === 'light' || v === 'dark' || v === 'transparent')
  ) {
    emit('patchSettings', { background: v });
  }
}
</script>

<template>
  <InspectorPanel
    :mobile-open
    title="Layout & export"
    collapsible
    @update:mobile-open="emit('update:mobileOpen', $event)"
  >
    <div class="space-y-3">
      <div class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">Layout mode</span>
        <SegmentedControl
          :model-value="settings.mode"
          :options="MODE_OPTIONS"
          label="Layout mode"
          @update:model-value="setField('mode', $event)"
        />
        <p class="text-[11px] leading-relaxed text-ink-muted">{{ MODE_CAPTIONS[settings.mode] }}</p>
      </div>

      <div v-if="settings.mode === 'grid'" class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">Grid columns</span>
        <SegmentedControl
          :model-value="String(settings.gridColumns)"
          :options="GRID_COL_OPTIONS"
          label="Grid columns"
          @update:model-value="setField('gridColumns', $event)"
        />
      </div>

      <template v-if="settings.mode === 'id-sheet'">
        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Paper size</span>
          <SegmentedControl
            :model-value="settings.idSheetPaper"
            :options="PAPER_OPTIONS"
            label="ID sheet paper size"
            @update:model-value="setField('idSheetPaper', $event)"
          />
        </div>
        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Card proportions</span>
          <SegmentedControl
            :model-value="settings.idSheetSizing"
            :options="ID_SIZING_OPTIONS"
            label="ID card proportions"
            @update:model-value="setField('idSheetSizing', $event)"
          />
        </div>
      </template>
    </div>

    <div v-if="hasVerticalSeamTrim" class="space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-medium tabular-nums text-ink-secondary">
          Seam {{ activeSeamIndex + 1 }}–{{ activeSeamIndex + 2 }} trim
        </span>
        <button
          v-if="activeSeam.overlapPx > 0 || activeSeam.topTrimPx > 0 || activeSeam.bottomTrimPx > 0"
          type="button"
          class="inline-flex min-h-11 items-center rounded px-2 text-[11px] text-ink-muted hover:text-ink cursor-pointer md:min-h-7"
          @click="emit('resetSeam')"
        >
          Reset seam
        </button>
      </div>

      <UiSlider
        :model-value="activeSeam.overlapPx"
        label="Scroll overlap"
        :min="0"
        :max="seamSliderMax"
        :step="1"
        :value-label="`${activeSeam.overlapPx} px`"
        :disabled
        @update:model-value="emit('updateSeam', { overlapPx: $event })"
      />

      <UiButton
        variant="outline"
        compact
        class="w-full"
        :disabled="disabled || detectingOverlap"
        @click="emit('autoDetectOverlap')"
      >
        {{ detectingOverlap ? 'Detecting overlap…' : 'Auto-detect overlap' }}
      </UiButton>
    </div>

    <UiSlider
      :model-value="settings.gapPx"
      label="Spacing gap"
      :min="0"
      :max="64"
      :step="2"
      :value-label="`${settings.gapPx} px`"
      :disabled
      @update:model-value="emit('patchSettings', { gapPx: $event })"
    />

    <div class="space-y-2.5">
      <div class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">Export format</span>
        <SegmentedControl
          :model-value="settings.exportFormat"
          :options="FORMAT_OPTIONS"
          label="Export format"
          @update:model-value="setField('exportFormat', $event)"
        />
      </div>

      <UiSlider
        v-if="settings.exportFormat === 'jpeg'"
        :model-value="settings.jpegQuality"
        label="JPEG quality"
        :min="50"
        :max="100"
        :step="1"
        :value-label="`${settings.jpegQuality}%`"
        :disabled
        @update:model-value="emit('patchSettings', { jpegQuality: $event })"
      />

      <div v-if="settings.exportFormat === 'pdf'" class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">PDF page size</span>
        <SegmentedControl
          :model-value="settings.pdfPageSize"
          :options="PDF_PAGE_OPTIONS"
          label="PDF page size"
          @update:model-value="setField('pdfPageSize', $event)"
        />
      </div>

      <p class="text-[11px] leading-relaxed text-ink-muted">
        All EXIF/GPS &amp; PDF metadata is stripped automatically on export.
      </p>
    </div>

    <InspectorDisclosure label="Advanced" :summary="advancedSummary">
      <template v-if="hasVerticalSeamTrim">
        <UiSlider
          v-for="edge in EDGE_TRIMS"
          :key="edge.key"
          :model-value="activeSeam[edge.key]"
          :label="edge.label"
          :min="0"
          :max="seamEdgeMax"
          :step="1"
          :value-label="`${activeSeam[edge.key]} px`"
          :disabled
          @update:model-value="emit('updateSeam', { [edge.key]: $event })"
        />
      </template>

      <UiSlider
        :model-value="settings.marginPx"
        label="Outer margin"
        :min="0"
        :max="120"
        :step="4"
        :value-label="`${settings.marginPx} px`"
        :disabled
        @update:model-value="emit('patchSettings', { marginPx: $event })"
      />

      <div v-if="settings.mode !== 'id-sheet'" class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">Background</span>
        <SegmentedControl
          :model-value="settings.background"
          :options="backgroundOptions"
          label="Background fill"
          @update:model-value="setField('background', $event)"
        />
      </div>
    </InspectorDisclosure>

    <FileDropzone
      title="Add more images"
      accept=".jpg,.jpeg,.png,.webp,image/*"
      multiple
      compact
      button-label="Add images"
      :disabled
      @files="emit('addFiles', $event)"
    />
  </InspectorPanel>
</template>
