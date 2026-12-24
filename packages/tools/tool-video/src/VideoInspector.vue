<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { formatByteSize } from '@suite/core';
import {
  InspectorPanel,
  SegmentedControl,
  SuiteInput,
  SuiteSwitch,
  type SegmentedOption,
} from '@suite/ui';
import type {
  BitratePlan,
  OutputDimensions,
  VideoResolutionPreset,
  VideoSizePreset,
} from './video-math.ts';

const {
  mobileOpen,
  sizePreset,
  customTargetMb,
  resolutionPreset,
  muteAudio,
  hasAudio,
  audioEncodeSupported,
  loopTrimRange,
  customBitrateKbpsText,
  bitratePlan,
  outputDimensions,
  metadataTagCount,
  disabled = false,
} = defineProps<{
  mobileOpen: boolean;
  sizePreset: VideoSizePreset;
  customTargetMb: string;
  resolutionPreset: VideoResolutionPreset;
  muteAudio: boolean;
  hasAudio: boolean;
  audioEncodeSupported: boolean;
  loopTrimRange: boolean;
  customBitrateKbpsText: string;
  bitratePlan: BitratePlan;
  outputDimensions: OutputDimensions;
  metadataTagCount: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:mobileOpen': [open: boolean];
  'update:sizePreset': [preset: VideoSizePreset];
  'update:customTargetMb': [value: string];
  'update:resolutionPreset': [preset: VideoResolutionPreset];
  'update:muteAudio': [muted: boolean];
  'update:loopTrimRange': [loop: boolean];
  'update:customBitrateKbpsText': [value: string];
}>();

const advancedOpen = ref(false);
const advancedPanelId = useId();

const sizeOptions: readonly SegmentedOption[] = [
  { value: 'balanced', label: 'Balanced' },
  { value: 'discord', label: '8 MB' },
  { value: 'email', label: '25 MB' },
  { value: 'custom', label: 'Custom' },
];

const resolutionOptions: readonly SegmentedOption[] = [
  { value: 'original', label: 'Original' },
  { value: '1080p', label: '1080p' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
];

const formattedVideoMbps = computed(() => {
  const mbps = bitratePlan.videoBitrateBps / 1_000_000;
  return mbps >= 1
    ? `${mbps.toFixed(2)} Mbps`
    : `${Math.round(bitratePlan.videoBitrateBps / 1000)} kbps`;
});

const presetHint = computed(() => {
  const est = formatByteSize(bitratePlan.estimatedBytes);
  if (sizePreset === 'discord') {
    return `Target 8 MB (Chat/Discord) · ~${est} (${formattedVideoMbps.value})`;
  }
  if (sizePreset === 'email') {
    return `Email / GitHub cap · ~${est} (${formattedVideoMbps.value})`;
  }
  if (sizePreset === 'custom') {
    return `Custom target · ~${est} (${formattedVideoMbps.value})`;
  }
  return `Auto quality · ~${est} (${formattedVideoMbps.value})`;
});

const muteSwitchDisabled = computed(() => disabled || !hasAudio || !audioEncodeSupported);

const muteDescription = computed(() => {
  if (!hasAudio) {
    return 'Source video has no audio track.';
  }
  if (!audioEncodeSupported) {
    return 'Audio encoding is unavailable in this browser — export will be muted.';
  }
  return 'Drops audio track to save bytes and remove background sound.';
});

function handleSizeChange(value: string): void {
  if (value === 'balanced' || value === 'discord' || value === 'email' || value === 'custom') {
    emit('update:sizePreset', value);
  }
}

function handleResolutionChange(value: string): void {
  if (value === 'original' || value === '1080p' || value === '720p' || value === '480p') {
    emit('update:resolutionPreset', value);
  }
}
</script>

<template>
  <InspectorPanel
    title="Export settings"
    :mobile-open
    @update:mobile-open="emit('update:mobileOpen', $event)"
  >
    <div class="space-y-4">
      <div class="space-y-1.5">
        <p class="text-[11px] font-medium text-ink-secondary">Target size</p>
        <SegmentedControl
          :model-value="sizePreset"
          :options="sizeOptions"
          label="Target size preset"
          @update:model-value="handleSizeChange"
        />
        <p class="font-mono text-[11px] text-ink-muted tabular-nums">
          {{ presetHint }}
        </p>
        <p v-if="bitratePlan.hitMinimumFloor" class="text-[11px] text-warning">
          Clip is long for this cap; using minimum safe bitrate. Trim or choose 480p to shrink
          further.
        </p>
      </div>

      <SuiteInput
        v-if="sizePreset === 'custom'"
        :model-value="customTargetMb"
        label="Custom target size (MB)"
        type="number"
        placeholder="8"
        hint="Video & audio bitrates adjust automatically for trimmed duration."
        :disabled
        @update:model-value="emit('update:customTargetMb', $event)"
      />

      <div class="space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <p class="text-[11px] font-medium text-ink-secondary">Resolution</p>
          <span class="font-mono text-[11px] text-ink-muted tabular-nums">
            {{ outputDimensions.width }}×{{ outputDimensions.height }}
          </span>
        </div>
        <SegmentedControl
          :model-value="resolutionPreset"
          :options="resolutionOptions"
          label="Resolution preset"
          @update:model-value="handleResolutionChange"
        />
      </div>

      <div class="border-t border-border pt-3">
        <SuiteSwitch
          :model-value="muteAudio"
          label="Remove audio (mute)"
          :description="muteDescription"
          :disabled="muteSwitchDisabled"
          @update:model-value="emit('update:muteAudio', $event)"
        />
      </div>

      <div class="border-t border-border pt-3">
        <button
          type="button"
          class="suite-touch-target flex w-full items-center justify-between text-left text-xs font-medium text-ink-secondary hover:text-ink"
          :aria-expanded="advancedOpen"
          :aria-controls="advancedPanelId"
          @click="advancedOpen = !advancedOpen"
        >
          <span>Advanced (bitrate · loop · metadata)</span>
          <span aria-hidden="true" class="font-mono text-[11px] text-ink-muted">
            {{ advancedOpen ? '▾' : '▸' }}
          </span>
        </button>

        <div v-if="advancedOpen" :id="advancedPanelId" class="mt-3 space-y-3">
          <SuiteSwitch
            :model-value="loopTrimRange"
            label="Loop trimmed range"
            description="Keep preview playback inside Start and End markers."
            :disabled
            @update:model-value="emit('update:loopTrimRange', $event)"
          />

          <SuiteInput
            :model-value="customBitrateKbpsText"
            label="Custom video bitrate (kbps)"
            type="number"
            placeholder="Auto from preset"
            hint="Leave blank to compute automatically from preset."
            :disabled
            @update:model-value="emit('update:customBitrateKbpsText', $event)"
          />

          <p
            class="rounded-md border border-border bg-surface-subtle px-2.5 py-2 text-[11px] text-ink-secondary"
          >
            Clean MP4 container (`fastStart`) automatically strips GPS coordinates, camera tags, and
            creation timestamps<span v-if="metadataTagCount > 0">
              ({{ metadataTagCount }} source tags detected)</span
            >.
          </p>
        </div>
      </div>
    </div>
  </InspectorPanel>
</template>
