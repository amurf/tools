<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import type * as PdfEngineNs from '@suite/engine-pdf';
import type {
  InkPoint,
  InkStroke,
  RenderedSignatureAsset,
  SignatureDatePreset,
  SignatureInkColor,
} from '@suite/engine-pdf';
import { SegmentedControl, SuiteButton, SuiteInput, type SegmentedOption } from '@suite/ui';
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
const typedName = ref('');
const dateChoice = ref<DateOrTextChoice>('iso');
const customStampText = ref('');
const uploadInputId = useId();

const drawCanvasRef = ref<HTMLCanvasElement | null>(null);
const typedPreviewCanvasRef = ref<HTMLCanvasElement | null>(null);
const strokes = ref<InkStroke[]>([]);
let activeStroke: InkPoint[] | null = null;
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

function paintDrawPad(): void {
  const canvas = drawCanvasRef.value;
  if (!canvas) return;
  const targetW = 460;
  const targetH = 190;
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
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

  const allStrokes: readonly InkStroke[] = activeStroke
    ? [...strokes.value, activeStroke]
    : strokes.value;
  if (allStrokes.length === 0) return;

  if (engineMod) {
    engineMod.paintQuadraticBezierStrokes(ctx, allStrokes, {
      color: inkColor.value,
      lineWidth: 3.2,
    });
  } else {
    void ensureEngine().then(() => {
      paintDrawPad();
    });
  }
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

async function addDrawnSignature(): Promise<void> {
  if (strokes.value.length === 0) return;
  try {
    const engine = await ensureEngine();
    const rendered = await engine.renderInkSignatureToPng(strokes.value, {
      color: inkColor.value,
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

function paintTypedPreview(): void {
  const canvas = typedPreviewCanvasRef.value;
  if (!canvas) return;
  const targetW = 460;
  const targetH = 120;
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
  ctx.font = `italic 500 44px ${fontStack}`;
  ctx.fillStyle = inkColor.value === 'navy' ? '#16336e' : '#111114';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width - 28);
  ctx.restore();
}

async function addTypedSignature(): Promise<void> {
  const text = typedName.value.trim();
  if (!text) return;
  try {
    const engine = await ensureEngine();
    const rendered = await engine.renderTypedSignatureToPng(text, {
      color: inkColor.value,
      scale: 3,
    });
    if (!rendered) return;
    emit('createImageAsset', {
      source: 'type',
      label: text.slice(0, 24),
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

watch(
  [mode, inkColor],
  () => {
    if (mode.value === 'draw') {
      paintDrawPad();
    } else if (mode.value === 'type') {
      paintTypedPreview();
    }
  },
  { flush: 'post' },
);

watch(
  typedName,
  () => {
    if (mode.value === 'type') {
      paintTypedPreview();
    }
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
  const drawCanvas = drawCanvasRef.value;
  if (drawCanvas) {
    drawCanvas.width = 0;
    drawCanvas.height = 0;
  }
  const typedCanvas = typedPreviewCanvasRef.value;
  if (typedCanvas) {
    typedCanvas.width = 0;
    typedCanvas.height = 0;
  }
});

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

    <div v-if="mode === 'draw' || mode === 'type' || mode === 'date'" class="space-y-1.5">
      <p class="text-[11px] font-medium text-ink-secondary">Ink color</p>
      <SegmentedControl
        :model-value="inkColor"
        :options="inkOptions"
        label="Ink color"
        @update:model-value="setInkColor"
      />
    </div>

    <!-- Draw ink pad -->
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
          @click="addDrawnSignature"
        >
          Place signature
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

    <!-- Type cursive signature -->
    <div v-else-if="mode === 'type'" class="space-y-2">
      <SuiteInput
        v-model="typedName"
        label="Full name or initials"
        placeholder="Alex Rivera"
        :disabled
      />
      <canvas
        ref="typedPreviewCanvasRef"
        role="img"
        aria-label="Typed signature preview"
        class="block h-16 w-full rounded-md border border-border bg-paper"
      />
      <SuiteButton
        variant="primary"
        compact
        class="w-full"
        :disabled="disabled || typedName.trim().length === 0"
        @click="addTypedSignature"
      >
        Place typed signature
      </SuiteButton>
    </div>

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
        Re-encoded locally through an offscreen canvas to strip EXIF metadata before embedding.
      </p>
    </div>

    <!-- Date & short text stamp -->
    <div v-else class="space-y-2">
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
