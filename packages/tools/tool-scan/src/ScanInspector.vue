<script setup lang="ts">
import { ref } from 'vue';
import { InspectorPanel, SegmentedControl, SuiteSlider, type SegmentedOption } from '@suite/ui';
import type {
  ScanExportFormat,
  ScanFilterMode,
  ScanPagePreset,
  ScanPdfPageSize,
} from './homography.ts';

const {
  mobileOpen,
  filterMode,
  pagePreset,
  exportFormat,
  pdfPageSize,
  contrast,
  jpegQuality,
  disabled = false,
} = defineProps<{
  mobileOpen: boolean;
  filterMode: ScanFilterMode;
  pagePreset: ScanPagePreset;
  exportFormat: ScanExportFormat;
  pdfPageSize: ScanPdfPageSize;
  contrast: number;
  jpegQuality: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:mobileOpen': [open: boolean];
  'update:filterMode': [mode: ScanFilterMode];
  'update:pagePreset': [preset: ScanPagePreset];
  'update:exportFormat': [format: ScanExportFormat];
  'update:pdfPageSize': [size: ScanPdfPageSize];
  'update:contrast': [value: number];
  'update:jpegQuality': [value: number];
}>();

const showAdvanced = ref(false);

const filterOptions: readonly { readonly value: ScanFilterMode; readonly label: string }[] = [
  { value: 'bw', label: 'Document B&W' },
  { value: 'grayscale', label: 'Clean Grayscale' },
  { value: 'color', label: 'Enhanced Color' },
  { value: 'original', label: 'Original' },
];

const exportFormatOptions: readonly SegmentedOption[] = [
  { value: 'pdf', label: 'PDF' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG' },
];

const pdfPageSizeOptions: readonly SegmentedOption[] = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
  { value: 'fit', label: 'Fit' },
];

const aspectPresetOptions: readonly { readonly value: ScanPagePreset; readonly label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'US Letter' },
  { value: 'receipt', label: 'Receipt' },
  { value: 'id-card', label: 'ID Card' },
];

function onSelectFormat(value: string): void {
  if (value === 'pdf' || value === 'jpeg' || value === 'png') {
    emit('update:exportFormat', value);
  }
}

function onSelectPdfSize(value: string): void {
  if (value === 'a4' || value === 'letter' || value === 'fit') {
    emit('update:pdfPageSize', value);
  }
}
</script>

<template>
  <InspectorPanel
    title="Scan settings"
    :mobile-open
    collapsible
    @update:mobile-open="emit('update:mobileOpen', $event)"
  >
    <div class="space-y-4">
      <!-- Primary 1: Scan cleanup filter preset -->
      <div>
        <p class="mb-1.5 text-[11px] font-medium text-ink-secondary">Scan filter</p>
        <div role="radiogroup" aria-label="Scan filter" class="grid grid-cols-2 gap-1.5">
          <button
            v-for="opt in filterOptions"
            :key="opt.value"
            type="button"
            role="radio"
            :aria-checked="filterMode === opt.value"
            :disabled
            class="min-h-11 rounded-md border px-2 py-1.5 text-center text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 md:min-h-8"
            :class="
              filterMode === opt.value
                ? 'border-accent bg-accent text-accent-ink'
                : 'border-border bg-canvas text-ink-secondary hover:border-border-strong hover:text-ink'
            "
            @click="emit('update:filterMode', opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <!-- Primary 2: Output format -->
      <div>
        <p class="mb-1.5 text-[11px] font-medium text-ink-secondary">Export format</p>
        <SegmentedControl
          :model-value="exportFormat"
          :options="exportFormatOptions"
          label="Export format"
          @update:model-value="onSelectFormat"
        />
      </div>

      <!-- Progressive disclosure: Advanced settings (collapsed by default per DESIGN.md) -->
      <div class="border-t border-border pt-3">
        <button
          type="button"
          :aria-expanded="showAdvanced"
          class="flex min-h-9 w-full items-center justify-between text-left text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer md:min-h-7"
          @click="showAdvanced = !showAdvanced"
        >
          <span>Advanced (page ratio, contrast)</span>
          <span class="font-mono text-[11px] text-ink-muted" aria-hidden="true">
            {{ showAdvanced ? '▾' : '▸' }}
          </span>
        </button>

        <div v-if="showAdvanced" class="mt-3 space-y-4">
          <!-- Page aspect preset -->
          <div>
            <p class="mb-1.5 text-[11px] font-medium text-ink-secondary">Page ratio</p>
            <div role="radiogroup" aria-label="Page ratio preset" class="grid grid-cols-2 gap-1.5">
              <button
                v-for="preset in aspectPresetOptions"
                :key="preset.value"
                type="button"
                role="radio"
                :aria-checked="pagePreset === preset.value"
                :disabled
                class="min-h-10 rounded-md border px-2 py-1 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 md:min-h-7"
                :class="
                  pagePreset === preset.value
                    ? 'border-accent bg-surface-subtle text-ink'
                    : 'border-border bg-canvas text-ink-secondary hover:border-border-strong hover:text-ink'
                "
                @click="emit('update:pagePreset', preset.value)"
              >
                {{ preset.label }}
              </button>
            </div>
          </div>

          <!-- PDF paper size -->
          <div v-if="exportFormat === 'pdf'">
            <p class="mb-1.5 text-[11px] font-medium text-ink-secondary">PDF page size</p>
            <SegmentedControl
              :model-value="pdfPageSize"
              :options="pdfPageSizeOptions"
              label="PDF page size"
              @update:model-value="onSelectPdfSize"
            />
          </div>

          <!-- Filter strength / contrast -->
          <SuiteSlider
            v-if="filterMode !== 'original'"
            :model-value="contrast"
            label="Filter strength"
            :min="10"
            :max="90"
            :step="5"
            :value-label="`${contrast}%`"
            :disabled
            @update:model-value="emit('update:contrast', $event)"
          />

          <!-- JPEG quality (applies to PDF and JPEG exports) -->
          <SuiteSlider
            v-if="exportFormat !== 'png'"
            :model-value="jpegQuality"
            label="JPEG quality"
            :min="60"
            :max="96"
            :step="2"
            :value-label="`${jpegQuality}%`"
            :disabled
            @update:model-value="emit('update:jpegQuality', $event)"
          />
        </div>
      </div>

      <p class="text-[11px] leading-relaxed text-ink-muted">
        Camera EXIF/GPS and PDF Info/XMP metadata are stripped automatically on export.
      </p>
    </div>
  </InspectorPanel>
</template>
