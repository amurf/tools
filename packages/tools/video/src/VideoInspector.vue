<script setup lang="ts">
import { computed } from 'vue';
import { formatByteSize } from '@tools/core';
import {
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  UiInput,
  UiSwitch,
  type SegmentedOption,
} from '@tools/ui';
import type { VideoExportSettings } from './useVideoWorkbench.ts';
import type {
  BitratePlan,
  OutputDimensions,
  VideoResolutionPreset,
  VideoSizePreset,
} from './video-math.ts';

const {
  mobileOpen,
  settings,
  effectiveMute,
  hasAudio,
  audioEncodeSupported,
  bitratePlan,
  outputDimensions,
  metadataTagCount,
  disabled = false,
} = defineProps<{
  mobileOpen: boolean;
  settings: VideoExportSettings;
  effectiveMute: boolean;
  hasAudio: boolean;
  audioEncodeSupported: boolean;
  bitratePlan: BitratePlan;
  outputDimensions: OutputDimensions;
  metadataTagCount: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:mobileOpen': [open: boolean];
  patch: [value: Partial<VideoExportSettings>];
}>();

const SIZE_VALUES: readonly VideoSizePreset[] = ['balanced', 'discord', 'email', 'custom'];
const RES_VALUES: readonly VideoResolutionPreset[] = ['original', '1080p', '720p', '480p'];
const SIZE_OPTS: readonly SegmentedOption[] = [
  { value: 'balanced', label: 'Balanced' },
  { value: 'discord', label: '8 MB' },
  { value: 'email', label: '25 MB' },
  { value: 'custom', label: 'Custom' },
];
const RES_OPTS: readonly SegmentedOption[] = [
  { value: 'original', label: 'Original' },
  { value: '1080p', label: '1080p' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
];
const HINT_PREFIX: Record<VideoSizePreset, string> = {
  balanced: 'Auto quality',
  discord: 'Target 8 MB (Chat/Discord)',
  email: 'Email / GitHub cap',
  custom: 'Custom target',
};

const presetHint = computed(() => {
  const mbps = bitratePlan.videoBitrateBps / 1_000_000;
  const rate =
    mbps >= 1
      ? `${mbps.toFixed(2)} Mbps`
      : `${Math.round(bitratePlan.videoBitrateBps / 1000)} kbps`;
  return `${HINT_PREFIX[settings.sizePreset]} · ~${formatByteSize(bitratePlan.estimatedBytes)} (${rate})`;
});

const muteDescription = computed(() => {
  if (!hasAudio) return 'Source video has no audio track.';
  if (!audioEncodeSupported) {
    return 'Audio encoding is unavailable in this browser — export will be muted.';
  }
  return 'Drops audio track to save bytes and remove background sound.';
});

function patchPick<K extends 'sizePreset' | 'resolutionPreset'>(
  key: K,
  allowed: readonly VideoExportSettings[K][],
  value: string,
): void {
  const match = allowed.find((item) => item === value);
  if (match !== undefined) emit('patch', { [key]: match });
}
</script>

<template>
  <InspectorPanel
    :mobile-open
    title="Export settings"
    collapsible
    @update:mobile-open="emit('update:mobileOpen', $event)"
  >
    <div class="space-y-1.5">
      <p class="text-[11px] font-medium text-ink-secondary">Target size</p>
      <SegmentedControl
        :model-value="settings.sizePreset"
        :options="SIZE_OPTS"
        label="Target size preset"
        @update:model-value="patchPick('sizePreset', SIZE_VALUES, $event)"
      />
      <p class="font-mono text-[11px] text-ink-muted tabular-nums">{{ presetHint }}</p>
      <p v-if="bitratePlan.hitMinimumFloor" class="text-[11px] text-warning">
        Clip is long for this cap; using minimum safe bitrate. Trim or choose 480p to shrink
        further.
      </p>
    </div>

    <UiInput
      v-if="settings.sizePreset === 'custom'"
      :model-value="settings.customTargetMb"
      label="Custom target size (MB)"
      type="number"
      placeholder="8"
      hint="Video & audio bitrates adjust automatically for trimmed duration."
      :disabled
      @update:model-value="emit('patch', { customTargetMb: $event })"
    />

    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <p class="text-[11px] font-medium text-ink-secondary">Resolution</p>
        <span class="font-mono text-[11px] text-ink-muted tabular-nums">
          {{ outputDimensions.width }}×{{ outputDimensions.height }}
        </span>
      </div>
      <SegmentedControl
        :model-value="settings.resolutionPreset"
        :options="RES_OPTS"
        label="Resolution preset"
        @update:model-value="patchPick('resolutionPreset', RES_VALUES, $event)"
      />
    </div>

    <div class="border-t border-border pt-3">
      <UiSwitch
        :model-value="effectiveMute"
        label="Remove audio (mute)"
        :description="muteDescription"
        :disabled="disabled || !hasAudio || !audioEncodeSupported"
        @update:model-value="emit('patch', { muteAudio: $event })"
      />
    </div>

    <InspectorDisclosure label="Advanced" summary="Bitrate · Loop · Metadata">
      <UiSwitch
        :model-value="settings.loopTrimRange"
        label="Loop trimmed range"
        description="Keep preview playback inside Start and End markers."
        :disabled
        @update:model-value="emit('patch', { loopTrimRange: $event })"
      />

      <UiInput
        :model-value="settings.customBitrateKbpsText"
        label="Custom video bitrate (kbps)"
        type="number"
        placeholder="Auto from preset"
        hint="Leave blank to compute automatically from preset."
        :disabled
        @update:model-value="emit('patch', { customBitrateKbpsText: $event })"
      />

      <p
        class="rounded-md border border-border bg-surface-subtle px-2.5 py-2 text-[11px] text-ink-secondary"
      >
        Exported MP4s automatically strip GPS coordinates, camera tags, and creation timestamps<span
          v-if="metadataTagCount > 0"
          class="tabular-nums"
        >
          ({{ metadataTagCount }} source tags detected)</span
        >.
      </p>
    </InspectorDisclosure>
  </InspectorPanel>
</template>
