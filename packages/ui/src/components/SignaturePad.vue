<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { releaseCanvas } from '@suite/core';
import SuiteButton from './SuiteButton.vue';
import SuiteInput from './SuiteInput.vue';

export interface SignaturePadPoint {
  readonly x: number;
  readonly y: number;
}

export type SignaturePadStroke = readonly SignaturePadPoint[];
export type SignaturePadInkColor = 'black' | 'navy';

const DEFAULT_TYPED_FONT_STACK =
  "'Snell Roundhand', 'Apple Chancery', 'Brush Script MT', 'Segoe Script', Georgia, serif";

const {
  mode,
  inkColor = 'black',
  disabled = false,
  canvasWidth = 460,
  canvasHeight = 190,
  typedCanvasHeight = 120,
  strokeWidth = 3.2,
  drawSubmitLabel = 'Place signature',
  typeSubmitLabel = 'Place typed signature',
  typedFontStack = DEFAULT_TYPED_FONT_STACK,
} = defineProps<{
  mode: 'draw' | 'type';
  inkColor?: SignaturePadInkColor;
  disabled?: boolean;
  canvasWidth?: number;
  canvasHeight?: number;
  typedCanvasHeight?: number;
  strokeWidth?: number;
  drawSubmitLabel?: string;
  typeSubmitLabel?: string;
  typedFontStack?: string;
}>();

const emit = defineEmits<{
  submitStrokes: [strokes: readonly SignaturePadStroke[]];
  submitTyped: [text: string];
}>();

const typedName = ref('');
const strokes = ref<SignaturePadStroke[]>([]);
const drawCanvasRef = ref<HTMLCanvasElement | null>(null);
const typedCanvasRef = ref<HTMLCanvasElement | null>(null);

let activeStroke: SignaturePadPoint[] | null = null;

function resolveInkHex(): string {
  return inkColor === 'navy' ? '#16336e' : '#111114';
}

function paintSmoothStrokes(
  ctx: CanvasRenderingContext2D,
  allStrokes: readonly SignaturePadStroke[],
): void {
  ctx.save();
  ctx.strokeStyle = resolveInkHex();
  ctx.fillStyle = resolveInkHex();
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of allStrokes) {
    const first = stroke[0];
    if (!first) continue;
    if (stroke.length === 1) {
      ctx.beginPath();
      ctx.arc(first.x, first.y, strokeWidth * 0.55, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < stroke.length - 1; i += 1) {
      const curr = stroke[i];
      const next = stroke[i + 1];
      if (!curr || !next) continue;
      ctx.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) / 2, (curr.y + next.y) / 2);
    }
    const last = stroke[stroke.length - 1];
    if (last) ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }
  ctx.restore();
}

function paintDrawPad(): void {
  const canvas = drawCanvasRef.value;
  if (!canvas) return;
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
    ? [...strokes.value, activeStroke]
    : strokes.value;
  if (allStrokes.length > 0) {
    paintSmoothStrokes(ctx, allStrokes);
  }
}

function paintTypedPreview(): void {
  const canvas = typedCanvasRef.value;
  if (!canvas) return;
  if (canvas.width !== canvasWidth || canvas.height !== typedCanvasHeight) {
    canvas.width = canvasWidth;
    canvas.height = typedCanvasHeight;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const text = typedName.value.trim();
  if (!text) return;

  ctx.save();
  ctx.font = `italic 500 44px ${typedFontStack}`;
  ctx.fillStyle = resolveInkHex();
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
  drawCanvasRef.value?.setPointerCapture(event.pointerId);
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
    strokes.value = [...strokes.value, [...activeStroke]];
  }
  activeStroke = null;
  paintDrawPad();
}

function clearInkPad(): void {
  strokes.value = [];
  activeStroke = null;
  paintDrawPad();
}

function submitDrawn(): void {
  if (strokes.value.length === 0) return;
  emit('submitStrokes', strokes.value);
}

function submitTyped(): void {
  const text = typedName.value.trim();
  if (!text) return;
  emit('submitTyped', text);
}

watch(
  [() => mode, () => inkColor, typedName],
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
        :disabled="disabled || strokes.length === 0"
        @click="submitDrawn"
      >
        {{ drawSubmitLabel }}
      </SuiteButton>
      <SuiteButton
        variant="outline"
        compact
        :disabled="disabled || strokes.length === 0"
        @click="clearInkPad"
      >
        Clear
      </SuiteButton>
    </div>
  </div>

  <div v-else class="space-y-2">
    <SuiteInput
      v-model="typedName"
      label="Full name or initials"
      placeholder="Alex Rivera"
      :disabled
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
      :disabled="disabled || typedName.trim().length === 0"
      @click="submitTyped"
    >
      {{ typeSubmitLabel }}
    </SuiteButton>
  </div>
</template>
