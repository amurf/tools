<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { loadHtmlImage, type NormalizedBox, type QuarterTurnDegrees } from '@suite/core';
import { SuiteButton } from '@suite/ui';
import { normalizeCropBox, releaseCanvasElement } from './image-preprocess.ts';

const {
  imageUrl,
  rotation = 0,
  cropRect = null,
  disabled = false,
  caption = 'Drag on image to focus a region (optional)',
} = defineProps<{
  readonly imageUrl: string;
  readonly rotation?: QuarterTurnDegrees;
  readonly cropRect?: NormalizedBox | null;
  readonly disabled?: boolean;
  readonly caption?: string;
}>();

const emit = defineEmits<{
  'update:cropRect': [box: NormalizedBox | null];
}>();

const canvasRef = shallowRef<HTMLCanvasElement | null>(null);
const loadedImage = shallowRef<HTMLImageElement | null>(null);
const dragStart = ref<{ readonly x: number; readonly y: number } | null>(null);
const draftBox = ref<NormalizedBox | null>(null);
const activePointerId = ref<number | null>(null);

const effectiveBox = computed<NormalizedBox | null>(() => draftBox.value ?? cropRect);

function drawCanvas(): void {
  const canvas = canvasRef.value;
  const img = loadedImage.value;
  if (!canvas) return;
  if (!img || !imageUrl) {
    releaseCanvasElement(canvas);
    return;
  }

  const quarterTurn = rotation === 90 || rotation === 270;
  const rotW = quarterTurn ? img.naturalHeight : img.naturalWidth;
  const rotH = quarterTurn ? img.naturalWidth : img.naturalHeight;
  const maxPreviewEdge = 1200;
  const scale = Math.min(1, maxPreviewEdge / Math.max(1, rotW, rotH));
  const cw = Math.max(1, Math.round(rotW * scale));
  const ch = Math.max(1, Math.round(rotH * scale));

  canvas.width = cw;
  canvas.height = ch;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, ch);
  ctx.save();
  ctx.translate(cw / 2, ch / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  const drawW = quarterTurn ? ch : cw;
  const drawH = quarterTurn ? cw : ch;
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  const box = effectiveBox.value;
  if (box) {
    const rx = Math.round(box.x * cw);
    const ry = Math.round(box.y * ch);
    const rw = Math.round(box.width * cw);
    const rh = Math.round(box.height * ch);

    ctx.save();
    ctx.fillStyle = 'rgba(24, 24, 27, 0.36)';
    ctx.beginPath();
    ctx.rect(0, 0, cw, ch);
    ctx.rect(rx, ry, rw, rh);
    ctx.fill('evenodd');

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2, Math.round(Math.min(cw, ch) / 300));
    ctx.strokeRect(rx, ry, rw, rh);

    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 1;
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.restore();
  }
}

function getNormalizedPoint(
  event: PointerEvent,
): { readonly x: number; readonly y: number } | null {
  const canvas = canvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
  return { x, y };
}

function handlePointerDown(event: PointerEvent): void {
  if (disabled || !loadedImage.value) return;
  const pt = getNormalizedPoint(event);
  if (!pt) return;
  activePointerId.value = event.pointerId;
  canvasRef.value?.setPointerCapture?.(event.pointerId);
  dragStart.value = pt;
  draftBox.value = { x: pt.x, y: pt.y, width: 0, height: 0 };
}

function handlePointerMove(event: PointerEvent): void {
  if (activePointerId.value !== event.pointerId || !dragStart.value) return;
  const pt = getNormalizedPoint(event);
  if (!pt) return;
  const start = dragStart.value;
  const x = Math.min(start.x, pt.x);
  const y = Math.min(start.y, pt.y);
  const width = Math.abs(pt.x - start.x);
  const height = Math.abs(pt.y - start.y);
  draftBox.value = { x, y, width, height };
  drawCanvas();
}

function finishDrag(event: PointerEvent): void {
  if (activePointerId.value !== event.pointerId) return;
  canvasRef.value?.releasePointerCapture?.(event.pointerId);
  activePointerId.value = null;
  const next = normalizeCropBox(draftBox.value);
  dragStart.value = null;
  draftBox.value = null;
  emit('update:cropRect', next);
  drawCanvas();
}

function clearCrop(): void {
  draftBox.value = null;
  dragStart.value = null;
  emit('update:cropRect', null);
}

watch(
  () => imageUrl,
  (url) => {
    loadedImage.value = null;
    if (!url) {
      drawCanvas();
      return;
    }
    void loadHtmlImage(url)
      .then((img) => {
        if (imageUrl !== url) return;
        loadedImage.value = img;
        drawCanvas();
      })
      .catch(() => {
        loadedImage.value = null;
        drawCanvas();
      });
  },
  { immediate: true },
);

watch([() => rotation, () => cropRect, canvasRef], () => {
  drawCanvas();
});

onBeforeUnmount(() => {
  if (canvasRef.value) {
    releaseCanvasElement(canvasRef.value);
  }
  loadedImage.value = null;
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col rounded-lg border border-border bg-surface">
    <div
      class="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs text-ink-secondary"
    >
      <span class="truncate">{{ cropRect ? 'Region crop active' : caption }}</span>
      <SuiteButton v-if="cropRect" variant="ghost" compact :disabled @click="clearCrop">
        Clear crop
      </SuiteButton>
    </div>

    <div
      class="flex min-h-60 flex-1 items-center justify-center overflow-hidden bg-surface-subtle p-3"
    >
      <canvas
        ref="canvasRef"
        role="img"
        aria-label="OCR source preview and optional region crop canvas"
        class="max-h-96 max-w-full cursor-crosshair touch-none rounded border border-border bg-surface object-contain"
        @pointerdown="handlePointerDown"
        @pointermove="handlePointerMove"
        @pointerup="finishDrag"
        @pointercancel="finishDrag"
      />
    </div>
  </div>
</template>
