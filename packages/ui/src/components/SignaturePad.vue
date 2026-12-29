<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  paintQuadraticBezierStrokes,
  releaseCanvas,
  SIGNATURE_INK_STYLES,
  TYPED_SIGNATURE_FONT_STACK,
  type InkPoint,
  type InkStroke,
  type SignatureInkColor,
} from '@suite/core';
import SuiteButton from './SuiteButton.vue';
import SuiteInput from './SuiteInput.vue';

export type SignaturePadPoint = InkPoint;
export type SignaturePadStroke = InkStroke;
export type SignaturePadInkColor = SignatureInkColor;

const {
  mode,
  inkColor = 'black',
  disabled = false,
  canvasWidth = 460,
  canvasHeight = 190,
  typedCanvasHeight = 120,
  strokeWidth = 3.2,
  strokes = undefined,
  typedName = undefined,
} = defineProps<{
  mode: 'draw' | 'type';
  inkColor?: SignaturePadInkColor;
  disabled?: boolean;
  canvasWidth?: number;
  canvasHeight?: number;
  typedCanvasHeight?: number;
  strokeWidth?: number;
  strokes?: readonly SignaturePadStroke[];
  typedName?: string;
}>();

const emit = defineEmits<{
  'update:strokes': [strokes: readonly SignaturePadStroke[]];
  'update:typedName': [value: string];
  submitStrokes: [strokes: readonly SignaturePadStroke[]];
  submitTyped: [text: string];
}>();

const localStrokes = ref<readonly SignaturePadStroke[]>([]);
const localTypedName = ref('');

const currentStrokes = computed<readonly SignaturePadStroke[]>(() => strokes ?? localStrokes.value);
const currentTypedName = computed<string>(() => typedName ?? localTypedName.value);

function setStrokes(next: readonly SignaturePadStroke[]): void {
  localStrokes.value = next;
  emit('update:strokes', next);
}

function setTypedName(next: string): void {
  localTypedName.value = next;
  emit('update:typedName', next);
}

const drawCanvasRef = ref<HTMLCanvasElement | null>(null);
const typedCanvasRef = ref<HTMLCanvasElement | null>(null);

let activeStroke: SignaturePadPoint[] | null = null;
let lastDrawCanvas: HTMLCanvasElement | null = null;
let lastTypedCanvas: HTMLCanvasElement | null = null;

function paintDrawPad(): void {
  const canvas = drawCanvasRef.value;
  if (!canvas) return;
  lastDrawCanvas = canvas;
  if (canvas.width !== canvasWidth || canvas.height !== canvasHeight) {
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Subtle baseline guide on the ink pad only (not exported)
  ctx.save();
  ctx.strokeStyle = 'rgba(113, 113, 122, 0.25)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(20, canvas.height - 34);
  ctx.lineTo(canvas.width - 20, canvas.height - 34);
  ctx.stroke();
  ctx.restore();

  const allStrokes: readonly SignaturePadStroke[] = activeStroke
    ? [...currentStrokes.value, activeStroke]
    : currentStrokes.value;
  if (allStrokes.length > 0) {
    paintQuadraticBezierStrokes(ctx, allStrokes, {
      color: inkColor,
      lineWidth: strokeWidth,
    });
  }
}

function paintTypedPreview(): void {
  const canvas = typedCanvasRef.value;
  if (!canvas) return;
  lastTypedCanvas = canvas;
  if (canvas.width !== canvasWidth || canvas.height !== typedCanvasHeight) {
    canvas.width = canvasWidth;
    canvas.height = typedCanvasHeight;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const text = currentTypedName.value.trim();
  if (!text) return;

  ctx.save();
  ctx.font = `italic 500 44px ${TYPED_SIGNATURE_FONT_STACK}`;
  ctx.fillStyle = SIGNATURE_INK_STYLES[inkColor].css;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width - 28);
  ctx.restore();
}

function getPadPoint(event: PointerEvent): SignaturePadPoint | null {
  const canvas = drawCanvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: ((event.clientX - rect.left) / rect.width) * canvas.width,
    y: ((event.clientY - rect.top) / rect.height) * canvas.height,
  };
}

function onPadPointerDown(event: PointerEvent): void {
  if (disabled) return;
  const pt = getPadPoint(event);
  if (!pt) return;
  activeStroke = [pt];
  try {
    drawCanvasRef.value?.setPointerCapture(event.pointerId);
  } catch {
    // Ignore pointer capture failures on synthetic or already-cancelled pointers.
  }
  paintDrawPad();
}

function onPadPointerMove(event: PointerEvent): void {
  if (!activeStroke) return;
  const pt = getPadPoint(event);
  if (!pt) return;
  activeStroke.push(pt);
  paintDrawPad();
}

function finishPadStroke(): void {
  if (!activeStroke) return;
  if (activeStroke.length > 0) {
    setStrokes([...currentStrokes.value, [...activeStroke]]);
  }
  activeStroke = null;
  paintDrawPad();
}

function clearInkPad(): void {
  setStrokes([]);
  activeStroke = null;
  paintDrawPad();
}

function submitDrawn(): void {
  if (currentStrokes.value.length === 0) return;
  emit('submitStrokes', currentStrokes.value);
}

function submitTyped(): void {
  const text = currentTypedName.value.trim();
  if (!text) return;
  emit('submitTyped', text);
}

watch(
  () => mode,
  (nextMode) => {
    if (nextMode === 'type' && lastDrawCanvas) {
      releaseCanvas(lastDrawCanvas);
      lastDrawCanvas = null;
    } else if (nextMode === 'draw' && lastTypedCanvas) {
      releaseCanvas(lastTypedCanvas);
      lastTypedCanvas = null;
    }
  },
);

watch(
  [() => mode, () => inkColor, currentStrokes, currentTypedName],
  () => {
    if (mode === 'draw') {
      paintDrawPad();
    } else {
      paintTypedPreview();
    }
  },
  { flush: 'post' },
);

onMounted(() => {
  paintDrawPad();
  paintTypedPreview();
});

onBeforeUnmount(() => {
  if (drawCanvasRef.value) releaseCanvas(drawCanvasRef.value);
  if (typedCanvasRef.value) releaseCanvas(typedCanvasRef.value);
  if (lastDrawCanvas) releaseCanvas(lastDrawCanvas);
  if (lastTypedCanvas) releaseCanvas(lastTypedCanvas);
});

defineExpose({
  clearInkPad,
});
</script>

<template>
  <div v-if="mode === 'draw'" class="space-y-2">
    <canvas
      ref="drawCanvasRef"
      role="img"
      aria-label="Signature drawing pad"
      class="block h-28 w-full touch-none rounded-md border border-border bg-paper cursor-crosshair"
      @pointerdown="onPadPointerDown"
      @pointermove="onPadPointerMove"
      @pointerup="finishPadStroke"
      @pointercancel="finishPadStroke"
    />
    <div class="flex items-center gap-2">
      <SuiteButton
        variant="primary"
        compact
        class="flex-1"
        :disabled="disabled || currentStrokes.length === 0"
        @click="submitDrawn"
      >
        Place signature
      </SuiteButton>
      <SuiteButton
        variant="outline"
        compact
        :disabled="disabled || currentStrokes.length === 0"
        @click="clearInkPad"
      >
        Clear
      </SuiteButton>
    </div>
  </div>

  <div v-else class="space-y-2">
    <SuiteInput
      :model-value="currentTypedName"
      label="Full name or initials"
      placeholder="Alex Rivera"
      :disabled
      @update:model-value="setTypedName"
    />
    <canvas
      ref="typedCanvasRef"
      role="img"
      aria-label="Typed signature preview"
      class="block h-16 w-full rounded-md border border-border bg-paper"
    />
    <SuiteButton
      variant="primary"
      compact
      class="w-full"
      :disabled="disabled || currentTypedName.trim().length === 0"
      @click="submitTyped"
    >
      Place typed signature
    </SuiteButton>
  </div>
</template>
