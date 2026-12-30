<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { formatTodayIso, type InkStroke } from '@tools/core';
import type * as PdfEngineNs from '@tools/engine-pdf';
import type {
  RenderedSignatureAsset,
  SignatureDatePreset,
  SignatureInkColor,
} from '@tools/engine-pdf';
import {
  SegmentedControl,
  SignatureCapturePanel,
  UiButton,
  UiInput,
  type SegmentedOption,
  type SignaturePadStroke,
} from '@tools/ui';
import { NON_PKI_DISCLOSURE, type SignWorkbenchController } from './useSignWorkbench.ts';

type CreatorMode = 'draw' | 'type' | 'upload' | 'date';
type DateOrTextChoice = SignatureDatePreset | 'text';

const { wb } = defineProps<{ wb: SignWorkbenchController }>();

const mode = ref<CreatorMode>('draw');
const inkColor = ref<SignatureInkColor>('black');
const strokes = ref<readonly InkStroke[]>([]);
const typedName = ref('');
const dateChoice = ref<DateOrTextChoice>('iso');
const customStampText = ref('');
const uploadInputId = useId();
const capturePanelRef = ref<InstanceType<typeof SignatureCapturePanel> | null>(null);

const MODE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'draw', label: 'Draw' },
  { value: 'type', label: 'Type' },
  { value: 'upload', label: 'Image' },
  { value: 'date', label: 'Date' },
];
const INK_OPTIONS: readonly SegmentedOption[] = [
  { value: 'black', label: 'Black' },
  { value: 'navy', label: 'Dark blue' },
];
const DATE_PRESET_OPTIONS: readonly SegmentedOption[] = [
  { value: 'iso', label: 'ISO' },
  { value: 'us', label: 'US' },
  { value: 'eu', label: 'EU' },
  { value: 'text', label: 'Text' },
];

const todayIso = formatTodayIso();
const [year = '', month = '', day = ''] = todayIso.split('-');
const datePreviewText = computed(() => {
  if (dateChoice.value === 'text') return customStampText.value.trim();
  if (dateChoice.value === 'us') return `${month}/${day}/${year}`;
  if (dateChoice.value === 'eu') return `${day}/${month}/${year}`;
  return todayIso;
});

let engineMod: typeof PdfEngineNs | null = null;
async function captureImage(
  source: 'draw' | 'type' | 'upload',
  label: string,
  render: (e: typeof PdfEngineNs) => Promise<RenderedSignatureAsset | null>,
  errorMsg: string,
  clearAfter = false,
): Promise<void> {
  try {
    const asset = await render((engineMod ??= await import('@tools/engine-pdf')));
    if (!asset) return;
    await wb.onCreateImageAsset({ source, label, asset });
    if (clearAfter) clearInkPad();
  } catch {
    wb.errorMessage.value = errorMsg;
  }
}

function clearInkPad(): void {
  strokes.value = [];
  capturePanelRef.value?.clearInkPad();
}
function setMode(next: string): void {
  if (next === 'draw' || next === 'type' || next === 'upload' || next === 'date') mode.value = next;
}
function setInkColor(next: string): void {
  if (next === 'black' || next === 'navy') inkColor.value = next;
}
function setDateChoice(next: string): void {
  if (next === 'iso' || next === 'us' || next === 'eu' || next === 'long' || next === 'text') {
    dateChoice.value = next;
  }
}

const onStrokes = (p: {
  readonly strokes: readonly SignaturePadStroke[];
  readonly inkColor: SignatureInkColor;
}) =>
  p.strokes.length > 0
    ? captureImage(
        'draw',
        'Ink signature',
        (e) =>
          e.renderInkSignatureToPng(p.strokes, { color: p.inkColor, lineWidth: 3.2, scale: 3 }),
        'Could not render ink signature.',
        true,
      )
    : undefined;

const onTyped = (p: { readonly text: string; readonly inkColor: SignatureInkColor }) => {
  const trimmed = p.text.trim();
  if (trimmed) {
    void captureImage(
      'type',
      trimmed.slice(0, 24),
      (e) => e.renderTypedSignatureToPng(trimmed, { color: p.inkColor, scale: 3 }),
      'Could not render typed signature.',
    );
  }
};

function onUpload(event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return;
  const file = event.target.files?.[0];
  event.target.value = '';
  if (file) {
    void captureImage(
      'upload',
      'Image signature',
      (e) => e.reencodeSignatureImageToCleanPng(file),
      'Could not read signature image. Choose a PNG, JPEG, or WebP image.',
    );
  }
}

function addDateOrTextStamp(): void {
  const text = datePreviewText.value.trim();
  if (!text) return;
  wb.onCreateTextAsset({
    label: dateChoice.value === 'text' ? text.slice(0, 24) : `Date (${text})`,
    text,
    inkColor: inkColor.value,
  });
}

defineExpose({ clearInkPad });
</script>

<template>
  <div class="space-y-3">
    <div class="space-y-1.5">
      <p class="text-[11px] font-medium text-ink-secondary">Add stamp</p>
      <SegmentedControl
        :model-value="mode"
        :options="MODE_OPTIONS"
        label="Signature mode"
        @update:model-value="setMode"
      />
    </div>

    <SignatureCapturePanel
      v-if="mode === 'draw' || mode === 'type'"
      ref="capturePanelRef"
      v-model:ink-color="inkColor"
      v-model:strokes="strokes"
      v-model:typed-name="typedName"
      :mode
      :disabled="wb.processing.value"
      :show-mode-switch="false"
      :show-disclosure="false"
      @submit-strokes="onStrokes"
      @submit-typed="onTyped"
    />

    <div v-else-if="mode === 'upload'" class="space-y-2">
      <input
        :id="uploadInputId"
        type="file"
        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
        class="sr-only"
        :disabled="wb.processing.value"
        @change="onUpload"
      />
      <label
        :for="uploadInputId"
        class="flex min-h-11 w-full items-center justify-center rounded-md border border-dashed border-border-strong bg-surface-subtle px-3 py-2 text-xs font-medium text-ink hover:border-ink cursor-pointer md:min-h-8"
      >
        Choose signature PNG / JPG
      </label>
      <p class="text-[11px] leading-relaxed text-ink-muted">
        Metadata is stripped locally before embedding.
      </p>
    </div>

    <div v-else class="space-y-2.5">
      <div class="space-y-1.5">
        <p class="text-[11px] font-medium text-ink-secondary">Ink color</p>
        <SegmentedControl
          :model-value="inkColor"
          :options="INK_OPTIONS"
          label="Ink color"
          @update:model-value="setInkColor"
        />
      </div>
      <SegmentedControl
        :model-value="dateChoice"
        :options="DATE_PRESET_OPTIONS"
        label="Date or text stamp preset"
        @update:model-value="setDateChoice"
      />
      <UiInput
        v-if="dateChoice === 'text'"
        v-model="customStampText"
        label="Initials, name, or title"
        placeholder="A.R."
        :disabled="wb.processing.value"
      />
      <p
        v-else
        class="rounded-md border border-border bg-surface-subtle px-2.5 py-1.5 font-mono text-xs tabular-nums text-ink"
      >
        {{ datePreviewText }}
      </p>
      <UiButton
        variant="primary"
        compact
        class="w-full"
        :disabled="wb.processing.value || datePreviewText.length === 0"
        @click="addDateOrTextStamp"
      >
        {{ dateChoice === 'text' ? 'Place text stamp' : 'Place date stamp' }}
      </UiButton>
    </div>

    <div v-if="wb.sessionAssets.value.length > 0" class="space-y-1.5 border-t border-border pt-2.5">
      <p class="text-[11px] font-medium text-ink-secondary">Session stamps (in-memory only)</p>
      <ul class="space-y-1.5">
        <li
          v-for="asset in wb.sessionAssets.value"
          :key="asset.id"
          class="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-subtle px-2 py-1.5"
        >
          <div class="flex min-w-0 items-center gap-2">
            <img
              v-if="asset.kind === 'image'"
              :src="asset.previewUrl"
              :alt="asset.label"
              class="h-6 max-w-14 shrink-0 rounded bg-paper object-contain px-0.5"
            />
            <span v-else class="truncate font-mono text-[11px] text-ink">{{ asset.text }}</span>
            <span v-if="asset.kind === 'image'" class="truncate text-[11px] text-ink-secondary">
              {{ asset.label }}
            </span>
          </div>
          <UiButton
            variant="outline"
            compact
            :disabled="wb.processing.value"
            @click="wb.onPlaceExistingAsset(asset.id)"
          >
            Place
          </UiButton>
        </li>
      </ul>
    </div>

    <p class="text-[11px] leading-relaxed text-ink-muted">{{ NON_PKI_DISCLOSURE }}</p>
  </div>
</template>
