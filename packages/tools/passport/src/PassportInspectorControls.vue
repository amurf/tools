<script setup lang="ts">
import { useId } from 'vue';
import {
  InspectorDisclosure,
  SegmentedControl,
  UiButton,
  UiInput,
  UiSlider,
  UiSwitch,
  type SegmentedOption,
} from '@tools/ui';
import {
  PASSPORT_PRESETS,
  PRINT_SHEETS,
  type PassportPresetId,
  type PrintSheetId,
} from './passport-presets.ts';
import {
  INITIAL_FRAMING_STATE,
  INITIAL_LIGHTING_STATE,
  hasLightingAdjustments,
  type PassportLightingState,
} from './passport-render.ts';
import type { PassportWorkbench } from './usePassportWorkbench.ts';

const { wb } = defineProps<{ wb: PassportWorkbench }>();

const presetSelectId = useId();
const toOpts = (...pairs: [string, string][]): readonly SegmentedOption[] =>
  pairs.map(([value, label]) => ({ value, label }));

const UNIT_OPTIONS = toOpts(['mm', 'mm'], ['in', 'in']);
const PORTAL_TARGET_OPTIONS = toOpts(
  ['0', 'Off'],
  ['240', '240 KB'],
  ['500', '500 KB'],
  ['1024', '1 MB'],
);
const SHEET_OPTIONS: readonly SegmentedOption[] = PRINT_SHEETS.map((s) => ({
  value: s.id,
  label: s.id === '10x15cm' ? '10×15' : s.label,
}));
const SHEET_FORMAT_OPTIONS = toOpts(['jpeg', 'JPEG'], ['pdf', 'PDF']);

type LightingSlider = readonly [keyof PassportLightingState, string, number, number, string];
const LIGHTING_SLIDERS: readonly LightingSlider[] = [
  ['brightness', 'Brightness', -25, 25, ''],
  ['contrast', 'Contrast', -25, 25, ''],
  ['warmth', 'Warmth', -25, 25, ''],
  ['edgeLift', 'Edge wall lift', 0, 30, '%'],
];

const isPresetId = (v: string): v is PassportPresetId => PASSPORT_PRESETS.some((p) => p.id === v);
const isPrintSheetId = (v: string): v is PrintSheetId => PRINT_SHEETS.some((s) => s.id === v);

function onPresetChange(e: Event): void {
  if (e.target instanceof HTMLSelectElement && isPresetId(e.target.value)) {
    wb.handlePresetChange(e.target.value);
  }
}

function onCustomDimChange(axis: 'width' | 'height', value: string): void {
  const n = Number.parseFloat(value);
  if (Number.isFinite(n) && n > 0) wb.customSpec.value = { ...wb.customSpec.value, [axis]: n };
}

const fmtLight = (key: keyof PassportLightingState, suffix: string): string => {
  const v = wb.lighting.value[key];
  return `${!suffix && v > 0 ? '+' : ''}${v}${suffix}`;
};
</script>

<template>
  <div class="space-y-3">
    <div class="space-y-1.5">
      <label :for="presetSelectId" class="block text-[11px] font-medium text-ink-secondary">
        Country / document
      </label>
      <select
        :id="presetSelectId"
        :value="wb.presetId.value"
        :disabled="wb.processing.value"
        class="min-h-11 w-full rounded-md border border-border bg-canvas px-2.5 text-sm text-ink focus:border-border-strong disabled:opacity-50 md:min-h-8 md:text-xs"
        @change="onPresetChange"
      >
        <option v-for="p in PASSPORT_PRESETS" :key="p.id" :value="p.id">{{ p.label }}</option>
      </select>
    </div>

    <div
      v-if="wb.presetId.value === 'custom'"
      class="space-y-2.5 rounded-md border border-border bg-canvas p-2.5"
    >
      <div class="space-y-1">
        <span class="block text-[11px] font-medium text-ink-secondary">Units</span>
        <SegmentedControl
          :model-value="wb.customSpec.value.unit"
          :options="UNIT_OPTIONS"
          label="Custom dimension units"
          @update:model-value="
            (u) =>
              (wb.customSpec.value =
                u === 'in'
                  ? { unit: 'in', width: 2, height: 2 }
                  : { unit: 'mm', width: 35, height: 45 })
          "
        />
      </div>
      <div class="grid grid-cols-2 gap-2">
        <UiInput
          v-for="axis in ['width', 'height'] as const"
          :key="axis"
          :model-value="String(wb.customSpec.value[axis])"
          :label="`${axis === 'width' ? 'Width' : 'Height'} (${wb.customSpec.value.unit})`"
          type="number"
          monospace
          :disabled="wb.processing.value"
          @update:model-value="(val) => onCustomDimChange(axis, val)"
        />
      </div>
    </div>
  </div>

  <div class="space-y-3">
    <UiSlider
      :model-value="Math.round(wb.framing.value.zoom * 100)"
      label="Zoom"
      :min="50"
      :max="400"
      :step="5"
      :value-label="`${Math.round(wb.framing.value.zoom * 100)}%`"
      :disabled="wb.processing.value"
      @update:model-value="
        (val) => (wb.framing.value = { ...wb.framing.value, zoom: Number((val / 100).toFixed(2)) })
      "
    />
    <UiSlider
      :model-value="wb.framing.value.tiltDegrees"
      label="Fine tilt"
      :min="-10"
      :max="10"
      :step="0.5"
      :value-label="`${wb.framing.value.tiltDegrees > 0 ? '+' : ''}${wb.framing.value.tiltDegrees.toFixed(1)}°`"
      :disabled="wb.processing.value"
      @update:model-value="(val) => (wb.framing.value = { ...wb.framing.value, tiltDegrees: val })"
    />
    <div class="grid grid-cols-2 gap-1.5">
      <UiButton
        variant="outline"
        compact
        :disabled="wb.processing.value"
        @click="wb.handleRotate90"
      >
        Rotate 90°
      </UiButton>
      <UiButton
        variant="ghost"
        compact
        :disabled="wb.processing.value"
        @click="wb.framing.value = { ...INITIAL_FRAMING_STATE }"
      >
        Center
      </UiButton>
    </div>
    <UiSwitch
      v-if="wb.mode.value === 'single'"
      :model-value="wb.showOverlay.value"
      label="Biometric guides"
      :disabled="wb.processing.value"
      @update:model-value="wb.showOverlay.value = $event"
    />
  </div>

  <div v-if="wb.mode.value === 'single'" class="space-y-2">
    <span class="block text-[11px] font-medium text-ink-secondary">Portal size limit</span>
    <SegmentedControl
      :model-value="String(wb.portalTargetKb.value ?? 0)"
      :options="PORTAL_TARGET_OPTIONS"
      label="Portal file size limit"
      @update:model-value="(v) => (wb.portalTargetKb.value = Number(v) > 0 ? Number(v) : null)"
    />
    <p class="text-[11px] leading-relaxed text-ink-muted">
      {{
        wb.portalTargetKb.value
          ? `Automatically adjusts JPEG quality to stay under ${wb.portalTargetKb.value >= 1024 ? '1 MB' : `${wb.portalTargetKb.value} KB`}.`
          : 'Exports full-quality 300 DPI JPEG with zero EXIF/GPS.'
      }}
    </p>
  </div>

  <div v-else class="space-y-3">
    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Print paper</span>
      <SegmentedControl
        :model-value="wb.sheetId.value"
        :options="SHEET_OPTIONS"
        label="Print sheet paper size"
        @update:model-value="(v) => isPrintSheetId(v) && (wb.sheetId.value = v)"
      />
    </div>
    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Sheet format</span>
      <SegmentedControl
        :model-value="wb.sheetFormat.value"
        :options="SHEET_FORMAT_OPTIONS"
        label="Print sheet export format"
        @update:model-value="(v) => (wb.sheetFormat.value = v === 'pdf' ? 'pdf' : 'jpeg')"
      />
    </div>
    <UiSwitch
      v-for="[label, description, modelRef] in [
        ['Crop marks', 'Hairline corner cut guides', wb.showCropMarks],
        ['Cut spacing', 'Subtle gap when tile count allows', wb.includeGap],
      ] as const"
      :key="label"
      :model-value="modelRef.value"
      :label
      :description
      :disabled="wb.processing.value"
      @update:model-value="modelRef.value = $event"
    />
    <p class="font-mono text-[11px] tabular-nums text-ink-muted">
      Fits {{ wb.sheetLayout.value.count }} photo{{ wb.sheetLayout.value.count === 1 ? '' : 's' }}
      at exact 300 DPI scale.
    </p>
  </div>

  <InspectorDisclosure
    label="Advanced (Lighting & wall)"
    :summary="hasLightingAdjustments(wb.lighting.value) ? 'active' : ''"
  >
    <UiSlider
      v-for="[key, label, min, max, suffix] in LIGHTING_SLIDERS"
      :key
      :model-value="wb.lighting.value[key]"
      :label
      :min
      :max
      :step="1"
      :value-label="fmtLight(key, suffix)"
      :disabled="wb.processing.value"
      @update:model-value="(val) => (wb.lighting.value = { ...wb.lighting.value, [key]: val })"
    />
    <UiButton
      v-if="hasLightingAdjustments(wb.lighting.value)"
      variant="ghost"
      compact
      class="w-full"
      @click="wb.lighting.value = { ...INITIAL_LIGHTING_STATE }"
    >
      Reset lighting
    </UiButton>
    <p class="text-[11px] leading-relaxed text-ink-muted">
      Subtle tonal cleanup only — passport agencies prohibit heavy airbrushing or altering facial
      features.
    </p>
  </InspectorDisclosure>
</template>
