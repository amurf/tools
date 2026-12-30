<script setup lang="ts">
import { computed } from 'vue';
import {
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  UiSlider,
  UiSwitch,
} from '@tools/ui';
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

const MODE_COPY: Readonly<Record<CompressionMode, string>> = {
  lossless: 'Optimizes PDF structure with zero quality loss to text or images.',
  balanced:
    'Shrinks large embedded photos and scans (150 DPI) while keeping text sharp and selectable.',
  smallest:
    'Aggressive image downsampling (110 DPI + optional B&W) to squeeze scanned packets under strict portal limits.',
};

const opts = (pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([value, label]) => ({ value, label, disabled }));
const modeOptions = computed(() =>
  opts([
    ['lossless', 'Lossless'],
    ['balanced', 'Balanced'],
    ['smallest', 'Smallest'],
  ]),
);
const targetOptions = computed(() =>
  opts([
    ['none', 'Auto'],
    ['1mb', '1 MB'],
    ['2mb', '2 MB'],
    ['5mb', '5 MB'],
  ]),
);
const advancedSummary = computed(() =>
  mode === 'lossless'
    ? stripMetadata
      ? 'Strip metadata'
      : 'Keep metadata'
    : `${dpi} DPI · ${jpegQuality}%${grayscale ? ' · B&W' : ''}`,
);
const onMode = (v: string) => {
  if (v === 'lossless' || v === 'balanced' || v === 'smallest') emit('update:mode', v);
};
const onTarget = (v: string) => {
  if (v === 'none' || v === '1mb' || v === '2mb' || v === '5mb') emit('update:targetPreset', v);
};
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
        @update:model-value="onMode"
      />
      <p class="text-[11px] leading-relaxed text-ink-muted">{{ MODE_COPY[mode] }}</p>
    </div>

    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Portal target cap</span>
      <SegmentedControl
        :model-value="targetPreset"
        :options="targetOptions"
        label="Target file size preset"
        @update:model-value="onTarget"
      />
      <p v-if="embeddedImageCount === 0 && mode !== 'lossless'" class="text-[11px] text-ink-muted">
        No embedded images found — lossless compression will be used.
      </p>
    </div>

    <InspectorDisclosure label="Advanced" :summary="advancedSummary">
      <template v-if="mode !== 'lossless'">
        <UiSlider
          :model-value="dpi"
          label="Image DPI cap"
          :min="70"
          :max="220"
          :step="10"
          :value-label="`${dpi} DPI`"
          :disabled
          @update:model-value="emit('update:dpi', $event)"
        />
        <UiSlider
          :model-value="jpegQuality"
          label="Image quality"
          :min="35"
          :max="92"
          :step="1"
          :value-label="`${jpegQuality}%`"
          :disabled
          @update:model-value="emit('update:jpegQuality', $event)"
        />
        <UiSwitch
          :model-value="grayscale"
          label="Grayscale images"
          description="Convert embedded scans to B&W for smaller forms"
          :disabled
          @update:model-value="emit('update:grayscale', $event)"
        />
      </template>
      <UiSwitch
        :model-value="stripMetadata"
        label="Strip PDF metadata"
        description="Remove author, title, and hidden document metadata"
        :disabled
        @update:model-value="emit('update:stripMetadata', $event)"
      />
    </InspectorDisclosure>
  </InspectorPanel>
</template>
