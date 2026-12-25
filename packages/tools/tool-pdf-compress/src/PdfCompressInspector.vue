<script setup lang="ts">
import { computed } from 'vue';
import {
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  SuiteSlider,
  SuiteSwitch,
  type SegmentedOption,
} from '@suite/ui';
import type { CompressionMode, TargetSizePreset } from './pdf-compress-utils.ts';

const {
  mode,
  dpi,
  jpegQuality,
  grayscale,
  stripMetadata,
  targetPreset,
  disabled,
  mobileOpen,
  embeddedImageCount,
} = defineProps<{
  mode: CompressionMode;
  dpi: number;
  jpegQuality: number;
  grayscale: boolean;
  stripMetadata: boolean;
  targetPreset: TargetSizePreset;
  disabled: boolean;
  mobileOpen: boolean;
  embeddedImageCount: number;
}>();

const emit = defineEmits<{
  'update:mode': [value: CompressionMode];
  'update:dpi': [value: number];
  'update:jpegQuality': [value: number];
  'update:grayscale': [value: boolean];
  'update:stripMetadata': [value: boolean];
  'update:targetPreset': [value: TargetSizePreset];
  'update:mobileOpen': [open: boolean];
}>();

const modeOptions = computed<readonly SegmentedOption[]>(() => [
  { value: 'lossless', label: 'Lossless', disabled },
  { value: 'balanced', label: 'Balanced', disabled },
  { value: 'smallest', label: 'Smallest', disabled },
]);

const targetOptions = computed<readonly SegmentedOption[]>(() => [
  { value: 'none', label: 'Auto', disabled },
  { value: '1mb', label: '1 MB', disabled },
  { value: '2mb', label: '2 MB', disabled },
  { value: '5mb', label: '5 MB', disabled },
]);

const MODE_DESCRIPTIONS: Readonly<Record<CompressionMode, string>> = {
  lossless:
    'Compacts PDF object streams, strips orphan bloat, and recompresses Flate streams with 100% crisp text & images.',
  balanced:
    'Downsamples oversized embedded photos/scans (150 DPI MozJPEG) while keeping selectable vector text intact.',
  smallest:
    'Aggressive image downsampling (110 DPI + optional B&W) to squeeze scanned packets under strict portal limits.',
};

const modeDescription = computed<string>(() => MODE_DESCRIPTIONS[mode]);

const advancedSummary = computed<string>(() => {
  if (mode === 'lossless') {
    return stripMetadata ? 'Strip metadata' : 'Keep metadata';
  }
  return `${dpi} DPI · ${jpegQuality}%${grayscale ? ' · B&W' : ''}`;
});

function onModeUpdate(next: string): void {
  if (next === 'lossless' || next === 'balanced' || next === 'smallest') {
    emit('update:mode', next);
  }
}

function onTargetUpdate(next: string): void {
  if (next === 'none' || next === '1mb' || next === '2mb' || next === '5mb') {
    emit('update:targetPreset', next);
  }
}
</script>

<template>
  <InspectorPanel
    title="Compression"
    :mobile-open
    collapsible
    @update:mobile-open="emit('update:mobileOpen', $event)"
  >
    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Mode</span>
      <SegmentedControl
        :model-value="mode"
        :options="modeOptions"
        label="Compression mode"
        @update:model-value="onModeUpdate"
      />
      <p class="text-[11px] leading-relaxed text-ink-muted">
        {{ modeDescription }}
      </p>
    </div>

    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Portal target cap</span>
      <SegmentedControl
        :model-value="targetPreset"
        :options="targetOptions"
        label="Target file size preset"
        @update:model-value="onTargetUpdate"
      />
      <p v-if="embeddedImageCount === 0 && mode !== 'lossless'" class="text-[11px] text-ink-muted">
        No embedded raster images detected in active PDF; structural compaction applies.
      </p>
    </div>

    <InspectorDisclosure label="Advanced" :summary="advancedSummary">
      <template v-if="mode !== 'lossless'">
        <SuiteSlider
          :model-value="dpi"
          label="Image DPI cap"
          :min="70"
          :max="220"
          :step="10"
          :value-label="`${dpi} DPI`"
          :disabled
          @update:model-value="emit('update:dpi', $event)"
        />

        <SuiteSlider
          :model-value="jpegQuality"
          label="Image quality"
          :min="35"
          :max="92"
          :step="1"
          :value-label="`${jpegQuality}%`"
          :disabled
          @update:model-value="emit('update:jpegQuality', $event)"
        />

        <SuiteSwitch
          :model-value="grayscale"
          label="Grayscale images"
          description="Convert embedded scans to B&W for smaller forms"
          :disabled
          @update:model-value="emit('update:grayscale', $event)"
        />
      </template>

      <SuiteSwitch
        :model-value="stripMetadata"
        label="Strip PDF metadata"
        description="Remove Info dictionary and XMP tags"
        :disabled
        @update:model-value="emit('update:stripMetadata', $event)"
      />
    </InspectorDisclosure>
  </InspectorPanel>
</template>
