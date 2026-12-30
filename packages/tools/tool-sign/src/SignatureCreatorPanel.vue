<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { InkStroke } from '@suite/core';
import type * as PdfEngineNs from '@suite/engine-pdf';
import type {
  RenderedSignatureAsset,
  SignatureDatePreset,
  SignatureInkColor,
} from '@suite/engine-pdf';
import {
  SegmentedControl,
  SignatureCapturePanel,
  SuiteButton,
  SuiteInput,
  type SegmentedOption,
  type SignaturePadStroke,
} from '@suite/ui';
import type { SessionStampAsset } from './sign-types.ts';

type CreatorMode = 'draw' | 'type' | 'upload' | 'date';
type DateOrTextChoice = SignatureDatePreset | 'text';

const { assets, disabled = false } = defineProps<{
  assets: readonly SessionStampAsset[];
  disabled?: boolean;
}>();

const emit = defineEmits<{
  createImageAsset: [
    payload: {
      readonly source: 'draw' | 'type' | 'upload';
      readonly label: string;
      readonly asset: RenderedSignatureAsset;
    },
  ];
  createTextAsset: [
    payload: {
      readonly label: string;
      readonly text: string;
      readonly inkColor: SignatureInkColor;
    },
  ];
  placeAsset: [assetId: string];
  error: [message: string];
}>();

const mode = ref<CreatorMode>('draw');
const inkColor = ref<SignatureInkColor>('black');
const strokes = ref<readonly InkStroke[]>([]);
const typedName = ref('');
const dateChoice = ref<DateOrTextChoice>('iso');
const customStampText = ref('');
const uploadInputId = useId();
const capturePanelRef = ref<InstanceType<typeof SignatureCapturePanel> | null>(null);

let engineMod: typeof PdfEngineNs | null = null;

async function ensureEngine(): Promise<typeof PdfEngineNs> {
  engineMod ??= await import('@suite/engine-pdf');
  return engineMod;
}

const modeOptions: readonly SegmentedOption[] = [
  { value: 'draw', label: 'Draw' },
  { value: 'type', label: 'Type' },
  { value: 'upload', label: 'Image' },
  { value: 'date', label: 'Date' },
];

const inkOptions: readonly SegmentedOption[] = [
  { value: 'black', label: 'Black' },
  { value: 'navy', label: 'Dark blue' },
];

const datePresetOptions: readonly SegmentedOption[] = [
  { value: 'iso', label: 'ISO' },
  { value: 'us', label: 'US' },
  { value: 'eu', label: 'EU' },
  { value: 'text', label: 'Text' },
];

const todayDate = new Date();
const datePreviewText = computed(() => {
  if (dateChoice.value === 'text') {
    return customStampText.value.trim();
  }
  const year = String(todayDate.getFullYear());
  const month = String(todayDate.getMonth() + 1).padStart(2, '0');
  const day = String(todayDate.getDate()).padStart(2, '0');
  if (dateChoice.value === 'us') return `${month}/${day}/${year}`;
  if (dateChoice.value === 'eu') return `${day}/${month}/${year}`;
  return `${year}-${month}-${day}`;
});

function setMode(next: string): void {
  if (next === 'draw' || next === 'type' || next === 'upload' || next === 'date') {
    mode.value = next;
  }
}

function setInkColor(next: string): void {
  if (next === 'black' || next === 'navy') {
    inkColor.value = next;
  }
}

function setDateChoice(next: string): void {
  if (next === 'iso' || next === 'us' || next === 'eu' || next === 'long' || next === 'text') {
    dateChoice.value = next;
  }
}

function clearInkPad(): void {
  strokes.value = [];
  capturePanelRef.value?.clearInkPad();
}

async function addDrawnSignature(payload: {
  readonly strokes: readonly SignaturePadStroke[];
  readonly inkColor: SignatureInkColor;
}): Promise<void> {
  if (payload.strokes.length === 0) return;
  try {
    const engine = await ensureEngine();
    const rendered = await engine.renderInkSignatureToPng(payload.strokes, {
      color: payload.inkColor,
      lineWidth: 3.2,
      scale: 3,
    });
    if (!rendered) return;
    emit('createImageAsset', {
      source: 'draw',
      label: 'Ink signature',
      asset: rendered,
    });
    clearInkPad();
  } catch {
    emit('error', 'Could not render ink signature.');
  }
}

async function addTypedSignature(payload: {
  readonly text: string;
  readonly inkColor: SignatureInkColor;
}): Promise<void> {
  const trimmed = payload.text.trim();
  if (!trimmed) return;
  try {
    const engine = await ensureEngine();
    const rendered = await engine.renderTypedSignatureToPng(trimmed, {
      color: payload.inkColor,
      scale: 3,
    });
    if (!rendered) return;
    emit('createImageAsset', {
      source: 'type',
      label: trimmed.slice(0, 24),
      asset: rendered,
    });
  } catch {
    emit('error', 'Could not render typed signature.');
  }
}

async function onSignatureImageSelected(event: Event): Promise<void> {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  try {
    const engine = await ensureEngine();
    const cleaned = await engine.reencodeSignatureImageToCleanPng(file);
    emit('createImageAsset', {
      source: 'upload',
      label: 'Image signature',
      asset: cleaned,
    });
  } catch {
    emit('error', 'Could not read signature image. Choose a PNG, JPEG, or WebP image.');
  }
}

function addDateOrTextStamp(): void {
  const text = datePreviewText.value.trim();
  if (!text) return;
  emit('createTextAsset', {
    label: dateChoice.value === 'text' ? text.slice(0, 24) : `Date (${text})`,
    text,
    inkColor: inkColor.value,
  });
}

defineExpose({
  clearInkPad,
});
</script>

<template>
  <div class="space-y-3">
    <div class="space-y-1.5">
      <p class="text-[11px] font-medium text-ink-secondary">Add stamp</p>
      <SegmentedControl
        :model-value="mode"
        :options="modeOptions"
        label="Signature mode"
        @update:model-value="setMode"
      />
    </div>

    <!-- Draw ink pad or type cursive signature via shared SignatureCapturePanel -->
    <SignatureCapturePanel
      v-if="mode === 'draw' || mode === 'type'"
      ref="capturePanelRef"
      v-model:ink-color="inkColor"
      v-model:strokes="strokes"
      v-model:typed-name="typedName"
      :mode
      :disabled
      :show-mode-switch="false"
      :show-disclosure="false"
      @submit-strokes="addDrawnSignature"
      @submit-typed="addTypedSignature"
    />

    <!-- Upload transparent signature PNG -->
    <div v-else-if="mode === 'upload'" class="space-y-2">
      <input
        :id="uploadInputId"
        type="file"
        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
        class="sr-only"
        :disabled
        @change="onSignatureImageSelected"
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

    <!-- Date & short text stamp -->
    <div v-else class="space-y-2.5">
      <div class="space-y-1.5">
        <p class="text-[11px] font-medium text-ink-secondary">Ink color</p>
        <SegmentedControl
          :model-value="inkColor"
          :options="inkOptions"
          label="Ink color"
          @update:model-value="setInkColor"
        />
      </div>
      <SegmentedControl
        :model-value="dateChoice"
        :options="datePresetOptions"
        label="Date or text stamp preset"
        @update:model-value="setDateChoice"
      />
      <SuiteInput
        v-if="dateChoice === 'text'"
        v-model="customStampText"
        label="Initials, name, or title"
        placeholder="A.R."
        :disabled
      />
      <p
        v-else
        class="rounded-md border border-border bg-surface-subtle px-2.5 py-1.5 font-mono text-xs tabular-nums text-ink"
      >
        {{ datePreviewText }}
      </p>
      <SuiteButton
        variant="primary"
        compact
        class="w-full"
        :disabled="disabled || datePreviewText.length === 0"
        @click="addDateOrTextStamp"
      >
        {{ dateChoice === 'text' ? 'Place text stamp' : 'Place date stamp' }}
      </SuiteButton>
    </div>

    <!-- Reusable in-session stamp library -->
    <div v-if="assets.length > 0" class="space-y-1.5 border-t border-border pt-2.5">
      <p class="text-[11px] font-medium text-ink-secondary">Session stamps (in-memory only)</p>
      <ul class="space-y-1.5">
        <li
          v-for="asset in assets"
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
            <span v-else class="truncate font-mono text-[11px] text-ink">
              {{ asset.text }}
            </span>
            <span v-if="asset.kind === 'image'" class="truncate text-[11px] text-ink-secondary">
              {{ asset.label }}
            </span>
          </div>
          <SuiteButton variant="outline" compact :disabled @click="emit('placeAsset', asset.id)">
            Place
          </SuiteButton>
        </li>
      </ul>
    </div>

    <p class="text-[11px] leading-relaxed text-ink-muted">
      Visual ink signature for everyday forms — not a cryptographic PKI/eIDAS digital certificate
      signature.
    </p>
  </div>
</template>
