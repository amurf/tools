<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import {
  clampNumber,
  isComposingEvent,
  isEditableTarget,
  loadHtmlImage,
  releaseCanvas,
} from '@tools/core';

const {
  originalUrl = '',
  processedUrl = '',
  originalLabel = 'Original',
  processedLabel = 'Optimized',
  alt = 'Image preview',
  compareEnabled = true,
} = defineProps<{
  originalUrl?: string;
  processedUrl?: string;
  originalLabel?: string;
  processedLabel?: string;
  alt?: string;
  compareEnabled?: boolean;
}>();

const INTERACTIVE_SEL =
  'button, a, summary, [role="button"], [role="switch"], [role="radio"], [role="checkbox"], input, textarea, select';

const compareMode = ref<'split' | 'hold'>('split');
const splitPercent = ref(50);
const holdingOriginal = ref(false);
const zoomLevel = ref<'fit' | 'actual'>('fit');
const canvasRef = ref<HTMLCanvasElement | null>(null);
const sliderId = useId();

let draggingSplit = false;
let loadSeq = 0;
let modeBeforeSpaceHold: 'split' | 'hold' | null = null;
let originalImg: HTMLImageElement | null = null;
let processedImg: HTMLImageElement | null = null;

const canCompare = computed(() => Boolean(compareEnabled && originalUrl && processedUrl));
const stageLabel = computed(() =>
  canCompare.value
    ? compareMode.value === 'hold'
      ? holdingOriginal.value
        ? originalLabel
        : processedLabel
      : `${originalLabel} / ${processedLabel}`
    : processedUrl
      ? processedLabel
      : originalLabel,
);

const loadImage = (src: string): Promise<HTMLImageElement | null> =>
  !src || typeof Image === 'undefined' ? Promise.resolve(null) : loadHtmlImage(src);

function drawCompareCanvas(): void {
  const canvas = canvasRef.value;
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;

  const base = processedImg ?? originalImg;
  if (!base || base.naturalWidth === 0 || base.naturalHeight === 0) {
    releaseCanvas(canvas);
    return;
  }

  const maxW = zoomLevel.value === 'actual' ? Math.min(base.naturalWidth, 2048) : 960;
  const scale = Math.min(1, maxW / base.naturalWidth);
  const w = Math.max(1, Math.round(base.naturalWidth * scale));
  const h = Math.max(1, Math.round(base.naturalHeight * scale));
  canvas.width = w;
  canvas.height = h;
  ctx.clearRect(0, 0, w, h);

  if (compareMode.value === 'hold') {
    ctx.drawImage(
      holdingOriginal.value ? (originalImg ?? base) : (processedImg ?? base),
      0,
      0,
      w,
      h,
    );
    return;
  }

  const splitX = Math.round((w * splitPercent.value) / 100);
  if (processedImg) ctx.drawImage(processedImg, 0, 0, w, h);
  if (originalImg && splitX > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitX, h);
    ctx.clip();
    ctx.drawImage(originalImg, 0, 0, w, h);
    ctx.restore();
  }
  if (originalImg && processedImg) {
    ctx.fillStyle = '#fafafa';
    ctx.fillRect(Math.max(0, splitX - 1), 0, 2, h);
    ctx.fillStyle = '#18181b';
    ctx.fillRect(splitX, 0, 1, h);
  }
}

async function refreshImages(): Promise<void> {
  const seq = ++loadSeq;
  const [orig, proc] = await Promise.all([loadImage(originalUrl), loadImage(processedUrl)]);
  if (seq !== loadSeq) return;
  originalImg = orig;
  processedImg = proc;
  drawCompareCanvas();
}

function updateSplitFromPointer(event: PointerEvent): void {
  const rect = canvasRef.value?.getBoundingClientRect();
  if (!rect || rect.width <= 0) return;
  splitPercent.value = clampNumber(
    Math.round(((event.clientX - rect.left) / rect.width) * 100),
    0,
    100,
  );
}

function onPointerDown(event: PointerEvent): void {
  if (
    event.currentTarget instanceof Element &&
    typeof event.currentTarget.setPointerCapture === 'function'
  ) {
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic PointerEvents without an active pointer may throw.
    }
  }
  if (compareMode.value === 'hold') {
    holdingOriginal.value = true;
    return;
  }
  draggingSplit = true;
  updateSplitFromPointer(event);
}

function onPointerUp(): void {
  draggingSplit = false;
  holdingOriginal.value = false;
}

function releaseSpaceHold(): void {
  if (modeBeforeSpaceHold !== null) {
    compareMode.value = modeBeforeSpaceHold;
    modeBeforeSpaceHold = null;
  }
  onPointerUp();
}

function onSpaceDown(event: KeyboardEvent): void {
  if (
    !canCompare.value ||
    isComposingEvent(event) ||
    event.code !== 'Space' ||
    isEditableTarget(event.target) ||
    (event.target instanceof Element && event.target.closest(INTERACTIVE_SEL) !== null)
  ) {
    return;
  }
  event.preventDefault();
  if (!event.repeat && modeBeforeSpaceHold === null) modeBeforeSpaceHold = compareMode.value;
  compareMode.value = 'hold';
  holdingOriginal.value = true;
}

const onSpaceUp = (e: KeyboardEvent): void => {
  if (e.code === 'Space') releaseSpaceHold();
};

const onSliderInput = (e: Event): void => {
  if (e.target instanceof HTMLInputElement) splitPercent.value = Number(e.target.value);
};

watch([() => originalUrl, () => processedUrl], () => {
  void refreshImages();
});
watch([compareMode, splitPercent, holdingOriginal, zoomLevel], drawCompareCanvas);

onMounted(() => {
  void refreshImages();
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onSpaceDown);
    window.addEventListener('keyup', onSpaceUp);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('blur', releaseSpaceHold);
  }
});

onBeforeUnmount(() => {
  loadSeq += 1;
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onSpaceDown);
    window.removeEventListener('keyup', onSpaceUp);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('blur', releaseSpaceHold);
  }
  if (canvasRef.value) releaseCanvas(canvasRef.value);
  originalImg = null;
  processedImg = null;
});
</script>

<template>
  <div class="flex flex-1 flex-col rounded-lg border border-border bg-surface">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
      <span class="text-xs font-medium text-ink">{{ stageLabel }}</span>
      <div class="flex flex-wrap items-center gap-1.5">
        <template v-if="canCompare">
          <button
            v-for="mode in ['split', 'hold'] as const"
            :key="mode"
            type="button"
            class="inline-flex min-h-11 items-center justify-center rounded border px-2.5 py-1 text-xs cursor-pointer md:min-h-7 md:px-2"
            :class="
              compareMode === mode
                ? 'border-border-strong bg-surface-subtle font-medium text-ink'
                : 'border-transparent text-ink-secondary hover:text-ink'
            "
            @click="compareMode = mode"
          >
            {{ mode === 'split' ? 'Split' : 'Hold (Space)' }}
          </button>
        </template>
        <button
          type="button"
          class="inline-flex min-h-11 items-center justify-center rounded border border-border px-2.5 py-1 font-mono text-xs tabular-nums text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7 md:px-2"
          @click="zoomLevel = zoomLevel === 'fit' ? 'actual' : 'fit'"
        >
          {{ zoomLevel === 'fit' ? 'Fit' : '100%' }}
        </button>
      </div>
    </div>

    <div
      class="ui-checker-backdrop relative flex min-h-64 flex-1 items-center justify-center overflow-auto p-4"
    >
      <canvas
        v-if="originalUrl || processedUrl"
        ref="canvasRef"
        :aria-label="alt"
        role="img"
        class="touch-none rounded border border-border/60 bg-transparent select-none"
        :class="[
          zoomLevel === 'fit' ? 'max-h-[56dvh] max-w-full object-contain' : 'max-w-none',
          compareMode === 'split' ? 'cursor-ew-resize' : 'cursor-pointer',
        ]"
        @pointerdown="onPointerDown"
        @pointermove="draggingSplit && compareMode === 'split' && updateSplitFromPointer($event)"
        @pointercancel="onPointerUp"
      />
      <slot v-else />
    </div>

    <div v-if="canCompare" class="flex items-center gap-3 border-t border-border px-3 py-2 text-xs">
      <template v-if="compareMode === 'split'">
        <label :for="sliderId" class="shrink-0 text-ink-secondary">Split</label>
        <input
          :id="sliderId"
          type="range"
          min="0"
          max="100"
          :value="splitPercent"
          aria-label="Before and after split position"
          class="min-h-11 flex-1 accent-accent cursor-pointer md:min-h-6"
          @input="onSliderInput"
        />
        <span class="w-9 text-right font-mono text-ink-muted tabular-nums"
          >{{ splitPercent }}%</span
        >
      </template>
      <button
        v-else
        type="button"
        class="ui-touch-target w-full rounded-md border border-border-strong bg-surface-subtle px-3 text-xs font-medium text-ink cursor-pointer"
        @pointerdown="holdingOriginal = true"
        @pointerup="holdingOriginal = false"
        @pointerleave="holdingOriginal = false"
      >
        {{ holdingOriginal ? `Showing ${originalLabel}` : `Hold to view ${originalLabel}` }}
      </button>
    </div>
  </div>
</template>
