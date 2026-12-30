<script setup lang="ts">
import { ref } from 'vue';
import type { SignatureInkColor } from '@suite/core';
import SegmentedControl, { type SegmentedOption } from './SegmentedControl.vue';
import SignaturePad, { type SignaturePadStroke } from './SignaturePad.vue';

type CaptureMode = 'draw' | 'type';

const {
  disabled = false,
  strokeWidth = 2.8,
  showDisclosure = true,
} = defineProps<{
  disabled?: boolean;
  strokeWidth?: number;
  showDisclosure?: boolean;
}>();

const emit = defineEmits<{
  submitStrokes: [
    payload: {
      readonly strokes: readonly SignaturePadStroke[];
      readonly inkColor: SignatureInkColor;
    },
  ];
  submitTyped: [payload: { readonly text: string; readonly inkColor: SignatureInkColor }];
}>();

const sigMode = ref<CaptureMode>('draw');
const inkColor = ref<SignatureInkColor>('black');
const signaturePadRef = ref<InstanceType<typeof SignaturePad> | null>(null);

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

function handleStrokes(strokes: readonly SignaturePadStroke[]): void {
  if (strokes.length === 0) return;
  emit('submitStrokes', { strokes, inkColor: inkColor.value });
}

function handleTyped(text: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  emit('submitTyped', { text: trimmed, inkColor: inkColor.value });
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
      :stroke-width
      @submit-strokes="handleStrokes"
      @submit-typed="handleTyped"
    />

    <p v-if="showDisclosure" class="text-[11px] leading-relaxed text-ink-muted">
      Visual ink signature for everyday forms — not a cryptographic PKI/eIDAS digital certificate
      signature.
    </p>
  </div>
</template>
