<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  FileDropzone,
  InspectorPanel,
  SegmentedControl,
  SuiteButton,
  SuiteSlider,
  type SegmentedOption,
} from '@suite/ui';
import type {
  GridColumns,
  IdSheetPaper,
  IdSheetSizing,
  PdfPageSize,
  SeamTrim,
  StitchBackground,
  StitchExportFormat,
  StitchLayoutMode,
} from './stitch-layout.ts';

const {
  mobileOpen,
  mode,
  gridColumns,
  idSheetPaper,
  idSheetSizing,
  gapPx,
  marginPx,
  background,
  exportFormat,
  jpegQuality,
  pdfPageSize,
  imageCount,
  activeSeamIndex,
  activeSeam,
  maxSeamOverlapPx,
  detectingOverlap = false,
  disabled = false,
} = defineProps<{
  mobileOpen: boolean;
  mode: StitchLayoutMode;
  gridColumns: GridColumns;
  idSheetPaper: IdSheetPaper;
  idSheetSizing: IdSheetSizing;
  gapPx: number;
  marginPx: number;
  background: StitchBackground;
  exportFormat: StitchExportFormat;
  jpegQuality: number;
  pdfPageSize: PdfPageSize;
  imageCount: number;
  activeSeamIndex: number;
  activeSeam: SeamTrim;
  maxSeamOverlapPx: number;
  detectingOverlap?: boolean;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:mobileOpen': [open: boolean];
  'update:mode': [mode: StitchLayoutMode];
  'update:gridColumns': [cols: GridColumns];
  'update:idSheetPaper': [paper: IdSheetPaper];
  'update:idSheetSizing': [sizing: IdSheetSizing];
  'update:gapPx': [gap: number];
  'update:marginPx': [margin: number];
  'update:background': [bg: StitchBackground];
  'update:exportFormat': [format: StitchExportFormat];
  'update:jpegQuality': [quality: number];
  'update:pdfPageSize': [size: PdfPageSize];
  updateSeam: [patch: Partial<SeamTrim>];
  autoDetectOverlap: [];
  resetSeam: [];
  addFiles: [files: File[]];
}>();

const showAdvancedTrim = ref(false);
const showMarginOptions = ref(false);

const modeOptions: readonly SegmentedOption[] = [
  { value: 'vertical', label: 'Vertical' },
  { value: 'horizontal', label: 'Row' },
  { value: 'grid', label: 'Grid' },
  { value: 'id-sheet', label: 'ID Sheet' },
];

const gridColumnOptions: readonly SegmentedOption[] = [
  { value: '2', label: '2 × N' },
  { value: '3', label: '3 × N' },
];

const paperOptions: readonly SegmentedOption[] = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'US Letter' },
];

const idSizingOptions: readonly SegmentedOption[] = [
  { value: 'iso-id1', label: 'ISO ID-1' },
  { value: 'fit-width', label: 'Fit Width' },
];

const exportFormatOptions: readonly SegmentedOption[] = [
  { value: 'png', label: 'PNG' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'pdf', label: 'PDF' },
];

const pdfPageOptions: readonly SegmentedOption[] = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
  { value: 'match-canvas', label: 'Canvas' },
];

const backgroundOptions = computed<readonly SegmentedOption[]>(() => [
  { value: 'white', label: 'White' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  {
    value: 'transparent',
    label: 'None',
    disabled: exportFormat !== 'png' || mode === 'id-sheet',
  },
]);

const MODE_CAPTIONS: Readonly<Record<StitchLayoutMode, string>> = {
  vertical: 'Stack screenshots vertically with normalized width and seam trim.',
  horizontal: 'Place images side-by-side with matched height.',
  grid: 'Balanced uniform-cell photo grid with configurable spacing.',
  'id-sheet': 'Center front & back ID cards on a print-ready white sheet (85.6 × 53.98 mm).',
};

const modeCaption = computed<string>(() => MODE_CAPTIONS[mode]);

const gridColumnsString = computed<string>(() => String(gridColumns));
const seamSliderMax = computed<number>(() => Math.max(40, maxSeamOverlapPx, activeSeam.overlapPx));
const seamEdgeMax = computed<number>(() => Math.max(40, Math.min(400, maxSeamOverlapPx)));

function onModeChange(next: string): void {
  if (next === 'vertical' || next === 'horizontal' || next === 'grid' || next === 'id-sheet') {
    emit('update:mode', next);
  }
}

function onGridColumnsChange(next: string): void {
  if (next === '2') emit('update:gridColumns', 2);
  else if (next === '3') emit('update:gridColumns', 3);
}

function onPaperChange(next: string): void {
  if (next === 'a4' || next === 'letter') {
    emit('update:idSheetPaper', next);
  }
}

function onIdSizingChange(next: string): void {
  if (next === 'iso-id1' || next === 'fit-width') {
    emit('update:idSheetSizing', next);
  }
}

function onBackgroundChange(next: string): void {
  if (next === 'white' || next === 'light' || next === 'dark' || next === 'transparent') {
    emit('update:background', next);
  }
}

function onExportFormatChange(next: string): void {
  if (next === 'png' || next === 'jpeg' || next === 'pdf') {
    emit('update:exportFormat', next);
  }
}

function onPdfPageChange(next: string): void {
  if (next === 'a4' || next === 'letter' || next === 'match-canvas') {
    emit('update:pdfPageSize', next);
  }
}
</script>

<template>
  <InspectorPanel
    :mobile-open
    title="Layout & Export"
    collapsible
    @update:mobile-open="emit('update:mobileOpen', $event)"
  >
    <!-- Layout Mode -->
    <div class="space-y-2 py-1">
      <div class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">Layout mode</span>
        <SegmentedControl
          :model-value="mode"
          :options="modeOptions"
          label="Layout mode"
          @update:model-value="onModeChange"
        />
        <p class="text-[11px] leading-relaxed text-ink-muted">
          {{ modeCaption }}
        </p>
      </div>

      <!-- Grid columns -->
      <div v-if="mode === 'grid'" class="space-y-1.5 pt-1">
        <span class="block text-[11px] font-medium text-ink-secondary">Grid columns</span>
        <SegmentedControl
          :model-value="gridColumnsString"
          :options="gridColumnOptions"
          label="Grid columns"
          @update:model-value="onGridColumnsChange"
        />
      </div>

      <!-- ID Card Sheet options -->
      <template v-if="mode === 'id-sheet'">
        <div class="space-y-1.5 pt-1">
          <span class="block text-[11px] font-medium text-ink-secondary">Paper size</span>
          <SegmentedControl
            :model-value="idSheetPaper"
            :options="paperOptions"
            label="ID sheet paper size"
            @update:model-value="onPaperChange"
          />
        </div>
        <div class="space-y-1.5 pt-1">
          <span class="block text-[11px] font-medium text-ink-secondary">Card proportions</span>
          <SegmentedControl
            :model-value="idSheetSizing"
            :options="idSizingOptions"
            label="ID card proportions"
            @update:model-value="onIdSizingChange"
          />
        </div>
      </template>
    </div>

    <!-- Vertical Stitch Seam Trim & Overlap -->
    <div
      v-if="mode === 'vertical' && imageCount >= 2"
      class="space-y-2.5 border-t border-border py-3"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-medium text-ink-secondary">
          Seam {{ activeSeamIndex + 1 }}–{{ activeSeamIndex + 2 }} trim
        </span>
        <button
          v-if="activeSeam.overlapPx > 0 || activeSeam.topTrimPx > 0 || activeSeam.bottomTrimPx > 0"
          type="button"
          class="text-[11px] text-ink-muted hover:text-ink cursor-pointer"
          @click="emit('resetSeam')"
        >
          Reset seam
        </button>
      </div>

      <SuiteSlider
        :model-value="activeSeam.overlapPx"
        label="Scroll overlap"
        :min="0"
        :max="seamSliderMax"
        :step="1"
        :value-label="`${activeSeam.overlapPx} px`"
        :disabled
        @update:model-value="emit('updateSeam', { overlapPx: $event })"
      />

      <SuiteButton
        variant="outline"
        compact
        class="w-full"
        :disabled="disabled || detectingOverlap"
        @click="emit('autoDetectOverlap')"
      >
        {{ detectingOverlap ? 'Detecting overlap…' : 'Auto-detect overlap' }}
      </SuiteButton>

      <button
        type="button"
        :aria-expanded="showAdvancedTrim"
        class="flex w-full items-center justify-between text-[11px] text-ink-secondary hover:text-ink cursor-pointer"
        @click="showAdvancedTrim = !showAdvancedTrim"
      >
        <span>
          Advanced (Top {{ activeSeam.topTrimPx }} · Bottom {{ activeSeam.bottomTrimPx }} px)
        </span>
        <span aria-hidden="true">{{ showAdvancedTrim ? '▾' : '▸' }}</span>
      </button>

      <div v-if="showAdvancedTrim" class="space-y-2.5 pt-1">
        <SuiteSlider
          :model-value="activeSeam.topTrimPx"
          label="Top trim (status bar)"
          :min="0"
          :max="seamEdgeMax"
          :step="1"
          :value-label="`${activeSeam.topTrimPx} px`"
          :disabled
          @update:model-value="emit('updateSeam', { topTrimPx: $event })"
        />
        <SuiteSlider
          :model-value="activeSeam.bottomTrimPx"
          label="Bottom trim (footer)"
          :min="0"
          :max="seamEdgeMax"
          :step="1"
          :value-label="`${activeSeam.bottomTrimPx} px`"
          :disabled
          @update:model-value="emit('updateSeam', { bottomTrimPx: $event })"
        />
      </div>
    </div>

    <!-- Spacing & Background -->
    <div class="space-y-2.5 border-t border-border py-3">
      <SuiteSlider
        :model-value="gapPx"
        label="Spacing gap"
        :min="0"
        :max="64"
        :step="2"
        :value-label="`${gapPx} px`"
        :disabled
        @update:model-value="emit('update:gapPx', $event)"
      />

      <button
        type="button"
        :aria-expanded="showMarginOptions"
        class="flex w-full items-center justify-between text-[11px] text-ink-secondary hover:text-ink cursor-pointer"
        @click="showMarginOptions = !showMarginOptions"
      >
        <span>Advanced (Margin {{ marginPx }} px · {{ background }})</span>
        <span aria-hidden="true">{{ showMarginOptions ? '▾' : '▸' }}</span>
      </button>

      <div v-if="showMarginOptions" class="space-y-2.5 pt-1">
        <SuiteSlider
          :model-value="marginPx"
          label="Outer margin"
          :min="0"
          :max="120"
          :step="4"
          :value-label="`${marginPx} px`"
          :disabled
          @update:model-value="emit('update:marginPx', $event)"
        />

        <div v-if="mode !== 'id-sheet'" class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Background</span>
          <SegmentedControl
            :model-value="background"
            :options="backgroundOptions"
            label="Background fill"
            @update:model-value="onBackgroundChange"
          />
        </div>
      </div>
    </div>

    <!-- Export Format -->
    <div class="space-y-2.5 border-t border-border py-3">
      <div class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">Export format</span>
        <SegmentedControl
          :model-value="exportFormat"
          :options="exportFormatOptions"
          label="Export format"
          @update:model-value="onExportFormatChange"
        />
      </div>

      <SuiteSlider
        v-if="exportFormat === 'jpeg'"
        :model-value="jpegQuality"
        label="JPEG quality"
        :min="50"
        :max="100"
        :step="1"
        :value-label="`${jpegQuality}%`"
        :disabled
        @update:model-value="emit('update:jpegQuality', $event)"
      />

      <div v-if="exportFormat === 'pdf'" class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">PDF page size</span>
        <SegmentedControl
          :model-value="pdfPageSize"
          :options="pdfPageOptions"
          label="PDF page size"
          @update:model-value="onPdfPageChange"
        />
      </div>

      <p class="text-[11px] leading-relaxed text-ink-muted">
        All EXIF/GPS &amp; PDF metadata is stripped automatically on export.
      </p>
    </div>

    <!-- Append more images -->
    <div class="border-t border-border py-3">
      <FileDropzone
        title="Add more images"
        accept=".jpg,.jpeg,.png,.webp,image/*"
        multiple
        compact
        button-label="Add images"
        :disabled
        @files="emit('addFiles', $event)"
      />
    </div>
  </InspectorPanel>
</template>
