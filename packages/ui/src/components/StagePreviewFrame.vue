<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { isComposingEvent, isEditableTarget, loadHtmlImage } from '@suite/core';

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

const SPACE_INTERACTIVE_SELECTOR =
  'button, a, summary, [role="button"], [role="switch"], [role="radio"], [role="checkbox"], input, textarea, select';

const compareMode = ref<'split' | 'hold'>('split');
const splitPercent = ref(50);
const holdingOriginal = ref(false);
const zoomLevel = ref<'fit' | 'actual'>('fit');

const stageLabel = computed(() => {
  if (compareEnabled && originalUrl && processedUrl) {
    if (compareMode.value === 'hold') {
      return holdingOriginal.value ? originalLabel : processedLabel;
    }
    return `${originalLabel} / ${processedLabel}`;
  }
  return processedUrl ? processedLabel : originalLabel;
});

const canvasRef = ref<HTMLCanvasElement | null>(null);
const sliderId = useId();
let draggingSplit = false;
let loadSeq = 0;
let modeBeforeSpaceHold: 'split' | 'hold' | null = null;
let originalImg: HTMLImageElement | null = null;
let processedImg: HTMLImageElement | null = null;

function isInteractiveSpaceTarget(target: EventTarget | null): boolean {
  if (isEditableTarget(target)) return true;
  return target instanceof Element && target.closest(SPACE_INTERACTIVE_SELECTOR) !== null;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (!src || typeof Image === 'undefined') return Promise.resolve(null);
  return loadHtmlImage(src);
}

function drawCompareCanvas(): void {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const base = processedImg ?? originalImg;
  if (!base || base.naturalWidth === 0 || base.naturalHeight === 0) {
    canvas.width = 0;
    canvas.height = 0;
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
    const target = holdingOriginal.value ? (originalImg ?? base) : (processedImg ?? base);
    ctx.drawImage(target, 0, 0, w, h);
    return;
  }

  // Split compare: left = Original, right = Processed
  const splitX = Math.round((w * splitPercent.value) / 100);
  if (processedImg) {
    ctx.drawImage(processedImg, 0, 0, w, h);
  }
  if (originalImg && splitX > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitX, h);
    ctx.clip();
    ctx.drawImage(originalImg, 0, 0, w, h);
    ctx.restore();
  }

  // Crisp 1px high-contrast divider line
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
  const canvas = canvasRef.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0) return;
  const pct = ((event.clientX - rect.left) / rect.width) * 100;
  splitPercent.value = Math.max(0, Math.min(100, Math.round(pct)));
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

function onPointerMove(event: PointerEvent): void {
  if (draggingSplit && compareMode.value === 'split') {
    updateSplitFromPointer(event);
  }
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
  holdingOriginal.value = false;
  draggingSplit = false;
}

function onSpaceDown(event: KeyboardEvent): void {
  if (
    !compareEnabled ||
    isComposingEvent(event) ||
    event.code !== 'Space' ||
    isInteractiveSpaceTarget(event.target)
  ) {
    return;
  }
  if (!originalUrl || !processedUrl) return;
  event.preventDefault();
  if (!event.repeat && modeBeforeSpaceHold === null) {
    modeBeforeSpaceHold = compareMode.value;
  }
  compareMode.value = 'hold';
  holdingOriginal.value = true;
}

function onSpaceUp(event: KeyboardEvent): void {
  if (event.code !== 'Space') return;
  releaseSpaceHold();
}

function onSliderInput(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLInputElement) {
    splitPercent.value = Number(target.value);
  }
}

watch([() => originalUrl, () => processedUrl], () => {
  void refreshImages();
});

watch([compareMode, splitPercent, holdingOriginal, zoomLevel], () => {
  drawCompareCanvas();
});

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
  const canvas = canvasRef.value;
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
  originalImg = null;
  processedImg = null;
});
</script>

<template>
  <div class="flex flex-1 flex-col rounded-lg border border-border bg-surface">
    <!-- Top minimal stage bar -->
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
      <div class="flex items-center gap-1.5 text-xs">
        <span class="font-medium text-ink">
          {{ stageLabel }}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <template v-if="compareEnabled && originalUrl && processedUrl">
          <button
            type="button"
            class="inline-flex min-h-11 items-center justify-center rounded border px-2.5 py-1 text-xs cursor-pointer md:min-h-7 md:px-2"
            :class="
              compareMode === 'split'
                ? 'border-border-strong bg-surface-subtle font-medium text-ink'
                : 'border-transparent text-ink-secondary hover:text-ink'
            "
            @click="compareMode = 'split'"
          >
            Split
          </button>
          <button
            type="button"
            class="inline-flex min-h-11 items-center justify-center rounded border px-2.5 py-1 text-xs cursor-pointer md:min-h-7 md:px-2"
            :class="
              compareMode === 'hold'
                ? 'border-border-strong bg-surface-subtle font-medium text-ink'
                : 'border-transparent text-ink-secondary hover:text-ink'
            "
            @click="compareMode = 'hold'"
          >
            Hold (Space)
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

    <!-- Preview stage -->
    <div
      class="suite-checker-backdrop relative flex min-h-64 flex-1 items-center justify-center overflow-auto p-4"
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
        @pointermove="onPointerMove"
        @pointercancel="onPointerUp"
      />
      <slot v-else />
    </div>

    <!-- Accessible split slider / hold button bar -->
    <div
      v-if="compareEnabled && originalUrl && processedUrl"
      class="flex items-center gap-3 border-t border-border px-3 py-2 text-xs"
    >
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
      <template v-else>
        <button
          type="button"
          class="suite-touch-target w-full rounded-md border border-border-strong bg-surface-subtle px-3 text-xs font-medium text-ink cursor-pointer"
          @pointerdown="holdingOriginal = true"
          @pointerup="holdingOriginal = false"
          @pointerleave="holdingOriginal = false"
        >
          {{ holdingOriginal ? `Showing ${originalLabel}` : `Hold to view ${originalLabel}` }}
        </button>
      </template>
    </div>
  </div>
</template>
