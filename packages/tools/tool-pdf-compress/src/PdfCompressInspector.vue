<script setup lang="ts">
import { computed, ref } from 'vue';
import {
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
  keepLargerOutput,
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
  keepLargerOutput: boolean;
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
  'update:keepLargerOutput': [value: boolean];
  'update:mobileOpen': [open: boolean];
}>();

const showAdvanced = ref<boolean>(false);

const modeOptions: readonly SegmentedOption[] = [
  { value: 'lossless', label: 'Lossless' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'smallest', label: 'Smallest' },
];

const targetOptions: readonly SegmentedOption[] = [
  { value: 'none', label: 'Auto' },
  { value: '1mb', label: '1 MB' },
  { value: '2mb', label: '2 MB' },
  { value: '5mb', label: '5 MB' },
];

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
  const parts: string[] = [];
  if (targetPreset === '10mb') parts.push('10 MB');
  if (keepLargerOutput) parts.push('Allow larger');
  return parts.length > 0 ? `Advanced (${parts.join(' · ')})` : 'Advanced';
});

function onModeUpdate(next: string): void {
  if (next === 'lossless' || next === 'balanced' || next === 'smallest') {
    emit('update:mode', next);
  }
}

function onTargetUpdate(next: string): void {
  if (next === 'none' || next === '1mb' || next === '2mb' || next === '5mb' || next === '10mb') {
    emit('update:targetPreset', next);
  }
}

function onEmailTargetToggle(enabled: boolean): void {
  emit('update:targetPreset', enabled ? '10mb' : 'none');
}
</script>

<template>
  <InspectorPanel
    title="Compression"
    :mobile-open
    collapsible
    @update:mobile-open="emit('update:mobileOpen', $event)"
  >
    <div class="space-y-4">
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
          :model-value="targetPreset === '10mb' ? 'none' : targetPreset"
          :options="targetOptions"
          label="Target file size preset"
          compact
          @update:model-value="onTargetUpdate"
        />
        <p
          v-if="embeddedImageCount === 0 && mode !== 'lossless'"
          class="text-[11px] text-ink-muted"
        >
          No embedded raster images detected in active PDF; structural compaction applies.
        </p>
      </div>

      <div v-if="mode !== 'lossless'" class="space-y-3 border-t border-border pt-3">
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
      </div>

      <div class="border-t border-border pt-3">
        <SuiteSwitch
          :model-value="stripMetadata"
          label="Strip PDF metadata"
          description="Remove Info dictionary and XMP tags"
          :disabled
          @update:model-value="emit('update:stripMetadata', $event)"
        />
      </div>

      <div class="border-t border-border pt-3">
        <button
          type="button"
          class="suite-touch-target flex w-full items-center justify-between rounded-md px-1 text-left text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
          :aria-expanded="showAdvanced"
          @click="showAdvanced = !showAdvanced"
        >
          <span>{{ advancedSummary }}</span>
          <span class="font-mono text-[11px] text-ink-muted" aria-hidden="true">
            {{ showAdvanced ? '▾' : '▸' }}
          </span>
        </button>

        <div v-if="showAdvanced" class="mt-3 space-y-3">
          <SuiteSwitch
            :model-value="targetPreset === '10mb'"
            label="Email target (10 MB)"
            description="Adapt image compression to stay under 10 MB"
            :disabled
            @update:model-value="onEmailTargetToggle"
          />

          <SuiteSwitch
            :model-value="keepLargerOutput"
            label="Allow larger output"
            description="Keep re-encoded file even if not smaller than input"
            :disabled
            @update:model-value="emit('update:keepLargerOutput', $event)"
          />
        </div>
      </div>
    </div>
  </InspectorPanel>
</template>
