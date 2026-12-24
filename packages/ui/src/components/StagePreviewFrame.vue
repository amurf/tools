<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { isEditableTarget } from '../composables/useKeyboardShortcuts.ts';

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

const compareMode = ref<'split' | 'hold'>('split');
const splitPercent = ref(50);
const holdingOriginal = ref(false);
const zoomLevel = ref<'fit' | 'actual'>('fit');

const canvasRef = ref<HTMLCanvasElement | null>(null);
const sliderId = useId();
let draggingSplit = false;
let originalImg: HTMLImageElement | null = null;
let processedImg: HTMLImageElement | null = null;

function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (!src || typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.addEventListener('load', () => resolve(img), { once: true });
    img.addEventListener('error', () => resolve(null), { once: true });
    img.src = src;
  });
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
  const [orig, proc] = await Promise.all([loadImage(originalUrl), loadImage(processedUrl)]);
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

function onSpaceDown(event: KeyboardEvent): void {
  if (!compareEnabled || event.code !== 'Space' || isEditableTarget(event.target)) return;
  if (!originalUrl || !processedUrl) return;
  event.preventDefault();
  compareMode.value = 'hold';
  holdingOriginal.value = true;
}

function onSpaceUp(event: KeyboardEvent): void {
  if (event.code !== 'Space') return;
  if (holdingOriginal.value) {
    holdingOriginal.value = false;
  }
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
  }
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onSpaceDown);
    window.removeEventListener('keyup', onSpaceUp);
    window.removeEventListener('pointerup', onPointerUp);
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
          {{
            compareMode === 'hold'
              ? holdingOriginal
                ? originalLabel
                : processedLabel
              : `${originalLabel} / ${processedLabel}`
          }}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <template v-if="compareEnabled && originalUrl && processedUrl">
          <button
            type="button"
            class="rounded border px-2 py-1 text-xs cursor-pointer"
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
            class="rounded border px-2 py-1 text-xs cursor-pointer"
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
          class="rounded border border-border px-2 py-1 font-mono text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer"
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
        class="rounded border border-border/60 bg-transparent select-none"
        :class="[
          zoomLevel === 'fit' ? 'max-h-[56dvh] max-w-full object-contain' : 'max-w-none',
          compareMode === 'split' ? 'cursor-ew-resize' : 'cursor-pointer',
        ]"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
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
          class="flex-1 accent-accent cursor-pointer"
          @input="onSliderInput"
        />
        <span class="w-9 text-right font-mono text-ink-muted">{{ splitPercent }}%</span>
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
