<script setup lang="ts">
import { ref, useId } from 'vue';
import {
  SegmentedControl,
  SuiteButton,
  SuiteInput,
  SuiteSlider,
  SuiteSwitch,
  type SegmentedOption,
} from '@suite/ui';
import {
  PASSPORT_PRESETS,
  PRINT_SHEETS,
  type CustomPhotoSpec,
  type PassportPresetId,
  type PhysicalUnit,
  type PrintSheetId,
  type ResolvedPhotoDimensions,
} from './passport-presets.ts';
import {
  hasLightingAdjustments,
  type PassportFramingState,
  type PassportLightingState,
} from './passport-render.ts';

const {
  presetId,
  customSpec,
  dims,
  framing,
  lighting,
  mode,
  portalTargetKb,
  sheetId,
  sheetFormat,
  showOverlay,
  showCropMarks,
  includeGap,
  sheetTileCount,
  disabled = false,
} = defineProps<{
  presetId: PassportPresetId;
  customSpec: CustomPhotoSpec;
  dims: ResolvedPhotoDimensions;
  framing: PassportFramingState;
  lighting: PassportLightingState;
  mode: 'single' | 'sheet';
  portalTargetKb: number | null;
  sheetId: PrintSheetId;
  sheetFormat: 'jpeg' | 'pdf';
  showOverlay: boolean;
  showCropMarks: boolean;
  includeGap: boolean;
  sheetTileCount: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:presetId': [id: PassportPresetId];
  'update:customSpec': [spec: CustomPhotoSpec];
  'update:framing': [next: PassportFramingState];
  'update:lighting': [next: PassportLightingState];
  'update:portalTargetKb': [kb: number | null];
  'update:sheetId': [id: PrintSheetId];
  'update:sheetFormat': [format: 'jpeg' | 'pdf'];
  'update:showOverlay': [show: boolean];
  'update:showCropMarks': [show: boolean];
  'update:includeGap': [include: boolean];
  rotate90: [];
  resetFraming: [];
  resetLighting: [];
}>();

const presetSelectId = useId();
const showAdvanced = ref(false);

const unitOptions: readonly SegmentedOption[] = [
  { value: 'mm', label: 'mm' },
  { value: 'in', label: 'in' },
];

const portalTargetOptions: readonly SegmentedOption[] = [
  { value: '0', label: 'Off' },
  { value: '240', label: '240 KB' },
  { value: '500', label: '500 KB' },
  { value: '1024', label: '1 MB' },
];

const sheetOptions: readonly SegmentedOption[] = PRINT_SHEETS.map((sheet) => ({
  value: sheet.id,
  label: sheet.id === '10x15cm' ? '10×15' : sheet.label,
}));

const sheetFormatOptions: readonly SegmentedOption[] = [
  { value: 'jpeg', label: 'JPEG' },
  { value: 'pdf', label: 'PDF' },
];

function isPresetId(value: string): value is PassportPresetId {
  return PASSPORT_PRESETS.some((p) => p.id === value);
}

function isPrintSheetId(value: string): value is PrintSheetId {
  return PRINT_SHEETS.some((s) => s.id === value);
}

function onPresetChange(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLSelectElement && isPresetId(target.value)) {
    emit('update:presetId', target.value);
  }
}

function onCustomUnitChange(value: string): void {
  const unit: PhysicalUnit = value === 'in' ? 'in' : 'mm';
  const defaultW = unit === 'in' ? 2 : 35;
  const defaultH = unit === 'in' ? 2 : 45;
  emit('update:customSpec', { unit, width: defaultW, height: defaultH });
}

function onCustomWidthChange(value: string): void {
  const parsed = Number.parseFloat(value);
  if (Number.isFinite(parsed) && parsed > 0) {
    emit('update:customSpec', { ...customSpec, width: parsed });
  }
}

function onCustomHeightChange(value: string): void {
  const parsed = Number.parseFloat(value);
  if (Number.isFinite(parsed) && parsed > 0) {
    emit('update:customSpec', { ...customSpec, height: parsed });
  }
}

function onPortalTargetChange(value: string): void {
  const kb = Number(value);
  emit('update:portalTargetKb', kb > 0 ? kb : null);
}

function onSheetChange(value: string): void {
  if (isPrintSheetId(value)) {
    emit('update:sheetId', value);
  }
}

function onSheetFormatChange(value: string): void {
  emit('update:sheetFormat', value === 'pdf' ? 'pdf' : 'jpeg');
}
</script>

<template>
  <div class="space-y-3 py-3 first:pt-1">
    <div class="space-y-1.5">
      <label :for="presetSelectId" class="block text-[11px] font-medium text-ink-secondary">
        Country / document
      </label>
      <select
        :id="presetSelectId"
        :value="presetId"
        :disabled
        class="min-h-11 w-full rounded-md border border-border bg-canvas px-2.5 text-xs text-ink focus:border-border-strong disabled:opacity-50 md:min-h-8"
        @change="onPresetChange"
      >
        <option v-for="preset in PASSPORT_PRESETS" :key="preset.id" :value="preset.id">
          {{ preset.label }}
        </option>
      </select>
      <p class="font-mono text-[11px] tabular-nums text-ink-muted">
        {{ dims.widthPx }}×{{ dims.heightPx }} px · 300 DPI
      </p>
    </div>

    <div
      v-if="presetId === 'custom'"
      class="space-y-2.5 rounded-md border border-border bg-canvas p-2.5"
    >
      <div class="space-y-1">
        <span class="block text-[11px] font-medium text-ink-secondary">Units</span>
        <SegmentedControl
          :model-value="customSpec.unit"
          :options="unitOptions"
          label="Custom dimension units"
          compact
          @update:model-value="onCustomUnitChange"
        />
      </div>
      <div class="grid grid-cols-2 gap-2">
        <SuiteInput
          :model-value="String(customSpec.width)"
          :label="`Width (${customSpec.unit})`"
          type="number"
          monospace
          :disabled
          @update:model-value="onCustomWidthChange"
        />
        <SuiteInput
          :model-value="String(customSpec.height)"
          :label="`Height (${customSpec.unit})`"
          type="number"
          monospace
          :disabled
          @update:model-value="onCustomHeightChange"
        />
      </div>
    </div>
  </div>

  <div class="space-y-3 py-3">
    <SuiteSlider
      :model-value="Math.round(framing.zoom * 100)"
      label="Zoom"
      :min="50"
      :max="400"
      :step="5"
      :value-label="`${Math.round(framing.zoom * 100)}%`"
      :disabled
      @update:model-value="
        (val) => emit('update:framing', { ...framing, zoom: Number((val / 100).toFixed(2)) })
      "
    />

    <SuiteSlider
      :model-value="framing.tiltDegrees"
      label="Fine tilt"
      :min="-10"
      :max="10"
      :step="0.5"
      :value-label="`${framing.tiltDegrees > 0 ? '+' : ''}${framing.tiltDegrees.toFixed(1)}°`"
      :disabled
      @update:model-value="(val) => emit('update:framing', { ...framing, tiltDegrees: val })"
    />

    <div class="grid grid-cols-2 gap-1.5">
      <SuiteButton variant="outline" compact :disabled @click="emit('rotate90')">
        Rotate 90°
      </SuiteButton>
      <SuiteButton variant="ghost" compact :disabled @click="emit('resetFraming')">
        Center
      </SuiteButton>
    </div>

    <SuiteSwitch
      v-if="mode === 'single'"
      :model-value="showOverlay"
      label="Biometric guides"
      :disabled
      @update:model-value="(val) => emit('update:showOverlay', val)"
    />
  </div>

  <div v-if="mode === 'single'" class="space-y-2 py-3">
    <span class="block text-[11px] font-medium text-ink-secondary">Portal size limit</span>
    <SegmentedControl
      :model-value="String(portalTargetKb ?? 0)"
      :options="portalTargetOptions"
      label="Portal file size limit"
      compact
      @update:model-value="onPortalTargetChange"
    />
    <p class="text-[11px] leading-relaxed text-ink-muted">
      {{
        portalTargetKb
          ? `Binary-searches JPEG quality to stay strictly under ${portalTargetKb >= 1024 ? '1 MB' : `${portalTargetKb} KB`}.`
          : 'Exports full-quality 300 DPI JPEG with zero EXIF/GPS.'
      }}
    </p>
  </div>

  <div v-else class="space-y-3 py-3">
    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Print paper</span>
      <SegmentedControl
        :model-value="sheetId"
        :options="sheetOptions"
        label="Print sheet paper size"
        compact
        @update:model-value="onSheetChange"
      />
    </div>

    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Sheet format</span>
      <SegmentedControl
        :model-value="sheetFormat"
        :options="sheetFormatOptions"
        label="Print sheet export format"
        compact
        @update:model-value="onSheetFormatChange"
      />
    </div>

    <SuiteSwitch
      :model-value="showCropMarks"
      label="Crop marks"
      description="Hairline corner cut guides"
      :disabled
      @update:model-value="(val) => emit('update:showCropMarks', val)"
    />

    <SuiteSwitch
      :model-value="includeGap"
      label="Cut spacing"
      description="Subtle gap when tile count allows"
      :disabled
      @update:model-value="(val) => emit('update:includeGap', val)"
    />

    <p class="font-mono text-[11px] tabular-nums text-ink-muted">
      Fits {{ sheetTileCount }} photo{{ sheetTileCount === 1 ? '' : 's' }} at exact 300 DPI scale.
    </p>
  </div>

  <div class="py-3">
    <button
      type="button"
      class="flex min-h-9 w-full items-center justify-between text-left text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer md:min-h-7"
      :aria-expanded="showAdvanced"
      @click="showAdvanced = !showAdvanced"
    >
      <span>
        Advanced (Lighting &amp; wall){{ hasLightingAdjustments(lighting) ? ' · active' : '' }}
      </span>
      <span aria-hidden="true">{{ showAdvanced ? '▾' : '▸' }}</span>
    </button>

    <div v-if="showAdvanced" class="mt-3 space-y-3">
      <SuiteSlider
        :model-value="lighting.brightness"
        label="Brightness"
        :min="-25"
        :max="25"
        :step="1"
        :value-label="`${lighting.brightness > 0 ? '+' : ''}${lighting.brightness}`"
        :disabled
        @update:model-value="(val) => emit('update:lighting', { ...lighting, brightness: val })"
      />
      <SuiteSlider
        :model-value="lighting.contrast"
        label="Contrast"
        :min="-25"
        :max="25"
        :step="1"
        :value-label="`${lighting.contrast > 0 ? '+' : ''}${lighting.contrast}`"
        :disabled
        @update:model-value="(val) => emit('update:lighting', { ...lighting, contrast: val })"
      />
      <SuiteSlider
        :model-value="lighting.warmth"
        label="Warmth"
        :min="-25"
        :max="25"
        :step="1"
        :value-label="`${lighting.warmth > 0 ? '+' : ''}${lighting.warmth}`"
        :disabled
        @update:model-value="(val) => emit('update:lighting', { ...lighting, warmth: val })"
      />
      <SuiteSlider
        :model-value="lighting.edgeLift"
        label="Edge wall lift"
        :min="0"
        :max="30"
        :step="1"
        :value-label="`${lighting.edgeLift}%`"
        :disabled
        @update:model-value="(val) => emit('update:lighting', { ...lighting, edgeLift: val })"
      />

      <SuiteButton
        v-if="hasLightingAdjustments(lighting)"
        variant="ghost"
        compact
        class="w-full"
        @click="emit('resetLighting')"
      >
        Reset lighting
      </SuiteButton>

      <p class="text-[11px] leading-relaxed text-ink-muted">
        Subtle tonal cleanup only — passport agencies prohibit heavy airbrushing or altering facial
        features.
      </p>
    </div>
  </div>
</template>
