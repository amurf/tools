<script setup lang="ts">
import { ref } from 'vue';
import type * as PdfEngineNs from '@suite/engine-pdf';
import type { RenderedSignatureAsset, SignatureInkColor } from '@suite/engine-pdf';
import {
  SegmentedControl,
  SignaturePad,
  type SegmentedOption,
  type SignaturePadStroke,
} from '@suite/ui';

type SigMode = 'draw' | 'type';

const { disabled = false } = defineProps<{
  disabled?: boolean;
}>();

const emit = defineEmits<{
  placeSignature: [asset: RenderedSignatureAsset];
  error: [message: string];
}>();

const sigMode = ref<SigMode>('draw');
const inkColor = ref<SignatureInkColor>('black');
const signaturePadRef = ref<InstanceType<typeof SignaturePad> | null>(null);

let engineMod: typeof PdfEngineNs | null = null;

async function ensureEngine(): Promise<typeof PdfEngineNs> {
  engineMod ??= await import('@suite/engine-pdf');
  return engineMod;
}

const modeOptions: readonly SegmentedOption[] = [
  { value: 'draw', label: 'Draw' },
  { value: 'type', label: 'Type' },
];

const inkOptions: readonly SegmentedOption[] = [
  { value: 'black', label: 'Black' },
  { value: 'navy', label: 'Dark blue' },
];

function setSigMode(next: string): void {
  if (next === 'draw' || next === 'type') {
    sigMode.value = next;
  }
}

function setInkColor(next: string): void {
  if (next === 'black' || next === 'navy') {
    inkColor.value = next;
  }
}

function clearInkPad(): void {
  signaturePadRef.value?.clearInkPad();
}

async function placeDrawnSignature(strokes: readonly SignaturePadStroke[]): Promise<void> {
  if (strokes.length === 0) return;
  try {
    const engine = await ensureEngine();
    const asset = await engine.renderInkSignatureToPng(strokes, {
      color: inkColor.value,
      lineWidth: 2.8,
      scale: 3,
    });
    if (!asset) return;
    emit('placeSignature', asset);
  } catch {
    emit('error', 'Could not render drawn signature locally.');
  }
}

async function placeTypedSignature(text: string): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) return;
  try {
    const engine = await ensureEngine();
    const asset = await engine.renderTypedSignatureToPng(trimmed, {
      color: inkColor.value,
      scale: 3,
    });
    if (!asset) return;
    emit('placeSignature', asset);
  } catch {
    emit('error', 'Could not render typed signature locally.');
  }
}

defineExpose({
  clearInkPad,
});
</script>

<template>
  <div class="space-y-3">
    <div class="space-y-1.5">
      <p class="text-[11px] font-medium text-ink-secondary">Signature style</p>
      <SegmentedControl
        :model-value="sigMode"
        :options="modeOptions"
        label="Signature style"
        @update:model-value="setSigMode"
      />
    </div>

    <div class="space-y-1.5">
      <p class="text-[11px] font-medium text-ink-secondary">Ink color</p>
      <SegmentedControl
        :model-value="inkColor"
        :options="inkOptions"
        label="Signature ink color"
        @update:model-value="setInkColor"
      />
    </div>

    <SignaturePad
      ref="signaturePadRef"
      :mode="sigMode"
      :ink-color
      :disabled
      :canvas-width="420"
      :canvas-height="160"
      :typed-canvas-height="110"
      :stroke-width="2.8"
      @submit-strokes="placeDrawnSignature"
      @submit-typed="placeTypedSignature"
    />

    <p class="text-[11px] leading-relaxed text-ink-muted">
      Visual ink signature for everyday forms — not a cryptographic PKI/eIDAS digital certificate
      signature.
    </p>
  </div>
</template>
