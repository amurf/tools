<script setup lang="ts">
import { computed, ref } from 'vue';
import type { InkStroke, SignatureInkColor } from '@suite/core';
import SegmentedControl, { type SegmentedOption } from './SegmentedControl.vue';
import SignaturePad, { type SignaturePadStroke } from './SignaturePad.vue';

type CaptureMode = 'draw' | 'type';

const {
  mode = undefined,
  inkColor = undefined,
  strokes = undefined,
  typedName = undefined,
  disabled = false,
  strokeWidth = 2.8,
  canvasWidth = 420,
  canvasHeight = 160,
  typedCanvasHeight = 110,
  showModeSwitch = true,
  showInkPicker = true,
  showDisclosure = true,
} = defineProps<{
  mode?: CaptureMode;
  inkColor?: SignatureInkColor;
  strokes?: readonly InkStroke[];
  typedName?: string;
  disabled?: boolean;
  strokeWidth?: number;
  canvasWidth?: number;
  canvasHeight?: number;
  typedCanvasHeight?: number;
  showModeSwitch?: boolean;
  showInkPicker?: boolean;
  showDisclosure?: boolean;
}>();

const emit = defineEmits<{
  'update:inkColor': [value: SignatureInkColor];
  'update:strokes': [value: readonly InkStroke[]];
  'update:typedName': [value: string];
  submitStrokes: [
    payload: {
      readonly strokes: readonly SignaturePadStroke[];
      readonly inkColor: SignatureInkColor;
    },
  ];
  submitTyped: [payload: { readonly text: string; readonly inkColor: SignatureInkColor }];
}>();

const internalMode = ref<CaptureMode>('draw');
const internalInkColor = ref<SignatureInkColor>('black');
const internalStrokes = ref<readonly InkStroke[]>([]);
const internalTypedName = ref('');

const activeMode = computed<CaptureMode>(() => mode ?? internalMode.value);
const activeInkColor = computed<SignatureInkColor>(() => inkColor ?? internalInkColor.value);
const activeStrokes = computed<readonly InkStroke[]>(() => strokes ?? internalStrokes.value);
const activeTypedName = computed<string>(() => typedName ?? internalTypedName.value);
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
    internalMode.value = next;
  }
}

function setInkColor(next: string): void {
  if (next === 'black' || next === 'navy') {
    internalInkColor.value = next;
    emit('update:inkColor', next);
  }
}

function setStrokes(next: readonly InkStroke[]): void {
  internalStrokes.value = next;
  emit('update:strokes', next);
}

function setTypedName(next: string): void {
  internalTypedName.value = next;
  emit('update:typedName', next);
}

function clearInkPad(): void {
  setStrokes([]);
  signaturePadRef.value?.clearInkPad();
}

function handleStrokes(submittedStrokes: readonly SignaturePadStroke[]): void {
  if (submittedStrokes.length === 0) return;
  emit('submitStrokes', { strokes: submittedStrokes, inkColor: activeInkColor.value });
}

function handleTyped(text: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  emit('submitTyped', { text: trimmed, inkColor: activeInkColor.value });
}

defineExpose({
  clearInkPad,
});
</script>

<template>
  <div class="space-y-3">
    <div v-if="showModeSwitch && mode === undefined" class="space-y-1.5">
      <p class="text-[11px] font-medium text-ink-secondary">Signature style</p>
      <SegmentedControl
        :model-value="activeMode"
        :options="modeOptions"
        label="Signature style"
        @update:model-value="setSigMode"
      />
    </div>

    <div v-if="showInkPicker" class="space-y-1.5">
      <p class="text-[11px] font-medium text-ink-secondary">Ink color</p>
      <SegmentedControl
        :model-value="activeInkColor"
        :options="inkOptions"
        label="Signature ink color"
        @update:model-value="setInkColor"
      />
    </div>

    <SignaturePad
      ref="signaturePadRef"
      :strokes="activeStrokes"
      :typed-name="activeTypedName"
      :mode="activeMode"
      :ink-color="activeInkColor"
      :disabled
      :canvas-width
      :canvas-height
      :typed-canvas-height
      :stroke-width
      @update:strokes="setStrokes"
      @update:typed-name="setTypedName"
      @submit-strokes="handleStrokes"
      @submit-typed="handleTyped"
    />

    <p v-if="showDisclosure" class="text-[11px] leading-relaxed text-ink-muted">
      Visual ink signature for everyday forms — not a cryptographic PKI/eIDAS digital certificate
      signature.
    </p>
  </div>
</template>
