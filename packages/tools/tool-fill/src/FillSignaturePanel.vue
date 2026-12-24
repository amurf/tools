<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type * as PdfEngineNs from '@suite/engine-pdf';
import type {
  InkPoint,
  InkStroke,
  RenderedSignatureAsset,
  SignatureInkColor,
} from '@suite/engine-pdf';
import { SegmentedControl, SuiteButton, SuiteInput, type SegmentedOption } from '@suite/ui';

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
const typedName = ref('');
const strokes = ref<InkStroke[]>([]);
const drawCanvasRef = ref<HTMLCanvasElement | null>(null);
const typedCanvasRef = ref<HTMLCanvasElement | null>(null);

let activeStroke: InkPoint[] | null = null;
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

function paintDrawPad(): void {
  const canvas = drawCanvasRef.value;
  if (!canvas) return;
  const targetW = 420;
  const targetH = 160;
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Subtle baseline guide
  ctx.save();
  ctx.strokeStyle = 'rgba(113, 113, 122, 0.25)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(16, targetH - 32);
  ctx.lineTo(targetW - 16, targetH - 32);
  ctx.stroke();
  ctx.restore();

  if (strokes.value.length === 0) return;

  if (engineMod) {
    engineMod.paintQuadraticBezierStrokes(ctx, strokes.value, {
      color: inkColor.value,
      lineWidth: 2.8,
    });
    return;
  }

  ctx.save();
  ctx.strokeStyle = inkColor.value === 'navy' ? '#16336e' : '#111114';
  ctx.lineWidth = 2.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const stroke of strokes.value) {
    const first = stroke[0];
    if (!first) continue;
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < stroke.length; i++) {
      const pt = stroke[i];
      if (pt) ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function paintTypedPreview(): void {
  const canvas = typedCanvasRef.value;
  if (!canvas) return;
  const targetW = 420;
  const targetH = 110;
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const text = typedName.value.trim();
  if (!text) return;

  const fontStack =
    engineMod?.TYPED_SIGNATURE_FONT_STACK ??
    "'Snell Roundhand', 'Apple Chancery', 'Brush Script MT', 'Segoe Script', Georgia, serif";
  ctx.save();
  ctx.font = `italic 500 42px ${fontStack}`;
  ctx.fillStyle = inkColor.value === 'navy' ? '#16336e' : '#111114';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, targetW / 2, targetH / 2, targetW - 24);
  ctx.restore();
}

function getPadPoint(event: PointerEvent): InkPoint | null {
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
  strokes.value = [...strokes.value, activeStroke];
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

function onPadPointerUp(): void {
  activeStroke = null;
}

function clearPad(): void {
  activeStroke = null;
  strokes.value = [];
  paintDrawPad();
}

async function placeDrawnSignature(): Promise<void> {
  if (strokes.value.length === 0) return;
  try {
    const engine = await ensureEngine();
    const asset = await engine.renderInkSignatureToPng(strokes.value, {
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

async function placeTypedSignature(): Promise<void> {
  const trimmed = typedName.value.trim();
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

watch(
  [inkColor, sigMode, typedName],
  () => {
    paintDrawPad();
    paintTypedPreview();
  },
  { flush: 'post' },
);

onMounted(() => {
  void ensureEngine().then(() => {
    paintDrawPad();
    paintTypedPreview();
  });
});

onBeforeUnmount(() => {
  for (const canvas of [drawCanvasRef.value, typedCanvasRef.value]) {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
});
</script>

<template>
  <div class="space-y-3">
    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-muted">Signature style</span>
      <SegmentedControl
        :model-value="sigMode"
        :options="modeOptions"
        label="Signature style"
        compact
        @update:model-value="setSigMode"
      />
    </div>

    <div class="space-y-1.5">
      <span class="block text-[11px] font-medium text-ink-muted">Ink color</span>
      <SegmentedControl
        :model-value="inkColor"
        :options="inkOptions"
        label="Signature ink color"
        compact
        @update:model-value="setInkColor"
      />
    </div>

    <div v-if="sigMode === 'draw'" class="space-y-2">
      <canvas
        ref="drawCanvasRef"
        role="img"
        aria-label="Signature drawing pad"
        class="block h-28 w-full touch-none rounded-md border border-border-strong bg-white"
        @pointerdown="onPadPointerDown"
        @pointermove="onPadPointerMove"
        @pointerup="onPadPointerUp"
        @pointercancel="onPadPointerUp"
      />
      <div class="flex items-center gap-2">
        <SuiteButton
          variant="primary"
          compact
          class="flex-1"
          :disabled="disabled || strokes.length === 0"
          @click="placeDrawnSignature"
        >
          Place signature
        </SuiteButton>
        <SuiteButton
          variant="ghost"
          compact
          :disabled="disabled || strokes.length === 0"
          @click="clearPad"
        >
          Clear
        </SuiteButton>
      </div>
    </div>

    <div v-else class="space-y-2">
      <SuiteInput
        v-model="typedName"
        label="Full name or initials"
        placeholder="e.g. Alex Rivera"
        :disabled
      />
      <canvas
        ref="typedCanvasRef"
        role="img"
        aria-label="Typed signature preview"
        class="block h-20 w-full rounded-md border border-border bg-white"
      />
      <SuiteButton
        variant="primary"
        compact
        class="w-full"
        :disabled="disabled || typedName.trim().length === 0"
        @click="placeTypedSignature"
      >
        Place typed signature
      </SuiteButton>
    </div>

    <p class="text-[11px] leading-relaxed text-ink-muted">
      Visual ink signature for everyday forms — not a cryptographic PKI/eIDAS certificate.
    </p>
  </div>
</template>
