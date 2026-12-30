<script setup lang="ts">
import { computed } from 'vue';
import {
  FileDropzone,
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  UiButton,
  UiInput,
  UiSlider,
  UiSwitch,
} from '@tools/ui';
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
  'update:mobileOpen': [value: boolean];
  'update:format': [value: PdfImageFormat];
  'update:dpi': [value: PdfRenderDpi];
  'update:quality': [value: number];
  'update:transparentBackground': [value: boolean];
  'update:rangeText': [value: string];
  applyRange: [];
  selectAll: [];
  clearSelection: [];
  replaceFile: [files: File[]];
}>();

const FORMAT_COPY: Readonly<Record<PdfImageFormat, string>> = {
  png: 'Lossless PNG for crisp text and diagrams.',
  jpeg: 'Compact JPEG with opaque white page backdrop.',
  webp: 'Compact modern WebP for smaller files.',
};
const DPI_CAPTION: Readonly<Record<PdfRenderDpi, string>> = {
  150: 'Web',
  200: 'Print',
  300: 'High',
};
const opts = (pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([value, label]) => ({ value, label, disabled }));
const formatOptions = computed(() =>
  opts([
    ['png', 'PNG'],
    ['jpeg', 'JPEG'],
    ['webp', 'WebP'],
  ]),
);
const dpiOptions = computed(() =>
  opts([
    ['150', '150 DPI'],
    ['200', '200 DPI'],
    ['300', '300 DPI'],
  ]),
);
const advancedSummary = computed(() =>
  format !== 'jpeg' && transparentBackground
    ? `${selectedCount}/${totalPages} · Transparent`
    : `${selectedCount}/${totalPages} selected`,
);
const onFormat = (v: string) => {
  if (v === 'png' || v === 'jpeg' || v === 'webp') emit('update:format', v);
};
const onDpi = (v: string) => {
  if (v === '150' || v === '200' || v === '300')
    emit('update:dpi', v === '150' ? 150 : v === '200' ? 200 : 300);
};
</script>

<template>
  <InspectorPanel
    :mobile-open
    title="Output options"
    collapsible
    @update:mobile-open="emit('update:mobileOpen', $event)"
  >
    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Output format</span>
      <SegmentedControl
        :model-value="format"
        :options="formatOptions"
        label="Output image format"
        @update:model-value="onFormat"
      />
      <p class="text-[11px] leading-relaxed text-ink-muted">{{ FORMAT_COPY[format] }}</p>
    </div>

    <UiSlider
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

    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-medium text-ink-secondary">Resolution</span>
        <span class="font-mono text-[11px] text-ink-muted">{{ DPI_CAPTION[dpi] }}</span>
      </div>
      <SegmentedControl
        :model-value="String(dpi)"
        :options="dpiOptions"
        label="Resolution preset"
        @update:model-value="onDpi"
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

    <InspectorDisclosure label="Advanced" :summary="advancedSummary">
      <UiSwitch
        v-if="format !== 'jpeg'"
        :model-value="transparentBackground"
        label="Transparent background"
        description="Off uses a white paper backdrop."
        :disabled
        @update:model-value="emit('update:transparentBackground', $event)"
      />

      <form class="space-y-1.5" @submit.prevent="emit('applyRange')">
        <UiInput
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
        </UiInput>
        <p v-if="rangeError" role="alert" class="text-[11px] text-danger">{{ rangeError }}</p>
      </form>

      <div class="flex gap-1.5">
        <UiButton
          variant="outline"
          compact
          class="flex-1"
          :disabled="disabled || selectedCount === totalPages"
          @click="emit('selectAll')"
        >
          Select all
        </UiButton>
        <UiButton
          variant="outline"
          compact
          class="flex-1"
          :disabled="disabled || selectedCount === 0"
          @click="emit('clearSelection')"
        >
          Clear
        </UiButton>
      </div>
    </InspectorDisclosure>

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
