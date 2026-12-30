<script setup lang="ts">
import { InspectorDisclosure, SegmentedControl, type SegmentedOption } from '@tools/ui';
import { CURATED_MARKUP_COLORS, CURATED_THICKNESSES } from './editor-engine.ts';
import type { InspectedMetadata } from './exif-inspector.ts';
import type { EditGroup } from './useEditWorkbench.ts';

const {
  activeGroup,
  markupColor,
  markupThickness,
  hasVisualEdits,
  exportFormat,
  needsOrientationBake,
  inspecting,
  metadata,
  showExif,
} = defineProps<{
  activeGroup: EditGroup;
  markupColor: string;
  markupThickness: number;
  hasVisualEdits: boolean;
  exportFormat: 'png' | 'jpeg';
  needsOrientationBake: boolean;
  inspecting: boolean;
  metadata: InspectedMetadata | null;
  showExif: boolean;
}>();

const emit = defineEmits<{
  'update:markupColor': [value: string];
  'update:markupThickness': [value: number];
  'update:exportFormat': [value: 'png' | 'jpeg'];
  'update:showExif': [open: boolean];
}>();

const exportFormatOptions: readonly SegmentedOption[] = [
  { value: 'png', label: 'PNG' },
  { value: 'jpeg', label: 'JPEG' },
];

const thicknessOptions: readonly SegmentedOption[] = CURATED_THICKNESSES.map((t) => ({
  value: String(t.value),
  label: t.label,
}));

const SWATCH_BG_CLASS: Record<string, string> = {
  '#dc2626': 'bg-red-600',
  '#09090b': 'bg-zinc-950',
  '#fafafa': 'bg-zinc-50',
  '#d97706': 'bg-amber-600',
  '#15803d': 'bg-green-700',
};

function setThickness(next: string): void {
  const parsed = Number.parseInt(next, 10);
  if (Number.isFinite(parsed) && parsed > 0) {
    emit('update:markupThickness', parsed);
  }
}

function setExportFormat(next: string): void {
  if (next === 'png' || next === 'jpeg') {
    emit('update:exportFormat', next);
  }
}
</script>

<template>
  <div v-if="activeGroup === 'markup'" class="space-y-3">
    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Color</span>
      <div class="flex flex-wrap items-center gap-1" role="radiogroup" aria-label="Markup color">
        <button
          v-for="swatch in CURATED_MARKUP_COLORS"
          :key="swatch.hex"
          type="button"
          role="radio"
          :aria-label="swatch.label"
          :aria-checked="markupColor === swatch.hex"
          :title="swatch.label"
          class="inline-flex h-11 w-11 items-center justify-center rounded-full cursor-pointer md:h-7 md:w-7"
          @click="emit('update:markupColor', swatch.hex)"
        >
          <span
            class="h-5 w-5 rounded-full border transition-transform"
            :class="[
              SWATCH_BG_CLASS[swatch.hex] ?? 'bg-accent',
              markupColor === swatch.hex
                ? 'scale-110 border-ink ring-2 ring-ink/30'
                : 'border-border-strong opacity-85 hover:opacity-100',
            ]"
            aria-hidden="true"
          />
        </button>
      </div>
    </div>

    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-secondary">Stroke</span>
      <SegmentedControl
        :model-value="String(markupThickness)"
        :options="thicknessOptions"
        label="Stroke thickness"
        @update:model-value="setThickness"
      />
    </div>
  </div>

  <p v-else class="text-xs leading-relaxed text-ink-secondary">
    {{
      activeGroup === 'redact'
        ? 'Drag over sensitive text to overwrite pixels permanently on export.'
        : 'Drag to select a crop region, or rotate and flip from the bar above.'
    }}
  </p>

  <div class="space-y-1.5">
    <template v-if="hasVisualEdits">
      <span class="block text-[11px] font-medium text-ink-secondary">Format</span>
      <SegmentedControl
        :model-value="exportFormat"
        :options="exportFormatOptions"
        label="Edited export format"
        @update:model-value="setExportFormat"
      />
    </template>
    <p v-else-if="needsOrientationBake" class="text-xs leading-relaxed text-ink-secondary">
      Photo uses EXIF orientation — export will bake pixels upright while stripping all metadata so
      it never turns sideways.
    </p>
    <p v-else class="text-xs leading-relaxed text-ink-secondary">
      Zero visual edits — export removes EXIF/XMP/PNG metadata losslessly without re-encoding.
    </p>
  </div>

  <InspectorDisclosure
    :model-value="showExif"
    label="EXIF & GPS"
    @update:model-value="emit('update:showExif', $event)"
  >
    <template #summary>
      <span v-if="inspecting">Checking…</span>
      <span v-else-if="metadata?.hasGps" class="font-medium text-warning">
        GPS · {{ metadata.entries.length }} tags
      </span>
      <span v-else-if="metadata && metadata.entries.length > 0" class="text-ink">
        {{ metadata.entries.length }} tags
      </span>
      <span v-else>None</span>
    </template>

    <dl
      v-if="metadata && metadata.entries.length > 0"
      class="divide-y divide-border rounded-md border border-border bg-surface-subtle text-xs"
    >
      <div
        v-for="entry in metadata.entries"
        :key="entry.label"
        class="flex items-baseline justify-between gap-2 px-2.5 py-1.5"
      >
        <dt class="shrink-0 text-ink-secondary">{{ entry.label }}</dt>
        <dd
          class="truncate text-right font-mono tabular-nums"
          :class="entry.sensitive ? 'font-medium text-warning' : 'text-ink'"
        >
          {{ entry.value }}
        </dd>
      </div>
    </dl>

    <p
      v-else
      class="rounded-md border border-border bg-surface-subtle p-2.5 text-xs text-ink-secondary"
    >
      No EXIF or GPS metadata detected in this image.
    </p>
  </InspectorDisclosure>
</template>
