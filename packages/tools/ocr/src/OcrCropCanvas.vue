<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  clampNumber,
  loadHtmlImage,
  releaseCanvas,
  type NormalizedBox,
  type QuarterTurnDegrees,
} from '@tools/core';
import { UiButton } from '@tools/ui';
import { normalizeCropBox } from './image-preprocess.ts';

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

const emit = defineEmits<{ 'update:cropRect': [box: NormalizedBox | null] }>();

const canvasRef = shallowRef<HTMLCanvasElement | null>(null);
const draftBox = ref<NormalizedBox | null>(null);
let loadedImage: HTMLImageElement | null = null;
let drag: { readonly id: number; readonly x: number; readonly y: number } | null = null;

function drawCanvas(): void {
  const canvas = canvasRef.value;
  if (!canvas) return;
  if (!loadedImage || !imageUrl) return releaseCanvas(canvas);

  const qt = rotation === 90 || rotation === 270;
  const [rotW, rotH] = qt
    ? [loadedImage.naturalHeight, loadedImage.naturalWidth]
    : [loadedImage.naturalWidth, loadedImage.naturalHeight];
  const scale = Math.min(1, 1200 / Math.max(1, rotW, rotH));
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
  const [dw, dh] = qt ? [ch, cw] : [cw, ch];
  ctx.drawImage(loadedImage, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();

  const box = draftBox.value ?? cropRect;
  if (!box) return;
  const rx = Math.round(box.x * cw),
    ry = Math.round(box.y * ch),
    rw = Math.round(box.width * cw),
    rh = Math.round(box.height * ch);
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

function getPt(e: PointerEvent): { readonly x: number; readonly y: number } | null {
  const r = canvasRef.value?.getBoundingClientRect();
  return !r || r.width <= 0 || r.height <= 0
    ? null
    : {
        x: clampNumber((e.clientX - r.left) / r.width, 0, 1),
        y: clampNumber((e.clientY - r.top) / r.height, 0, 1),
      };
}

function onPointerDown(e: PointerEvent): void {
  const pt = disabled || !loadedImage ? null : getPt(e);
  if (!pt) return;
  drag = { id: e.pointerId, ...pt };
  canvasRef.value?.setPointerCapture?.(e.pointerId);
  draftBox.value = { x: pt.x, y: pt.y, width: 0, height: 0 };
}

function onPointerMove(e: PointerEvent): void {
  if (drag?.id !== e.pointerId) return;
  const pt = getPt(e);
  if (!pt) return;
  draftBox.value = {
    x: Math.min(drag.x, pt.x),
    y: Math.min(drag.y, pt.y),
    width: Math.abs(pt.x - drag.x),
    height: Math.abs(pt.y - drag.y),
  };
  drawCanvas();
}

function finishDrag(e: PointerEvent): void {
  if (drag?.id !== e.pointerId) return;
  canvasRef.value?.releasePointerCapture?.(e.pointerId);
  drag = null;
  const next = normalizeCropBox(draftBox.value);
  draftBox.value = null;
  emit('update:cropRect', next);
  drawCanvas();
}

function clearCrop(): void {
  draftBox.value = null;
  drag = null;
  emit('update:cropRect', null);
}

watch(
  () => imageUrl,
  (url) => {
    loadedImage = null;
    if (!url) return drawCanvas();
    void loadHtmlImage(url)
      .then((img) => {
        if (imageUrl === url) {
          loadedImage = img;
          drawCanvas();
        }
      })
      .catch(() => {
        loadedImage = null;
        drawCanvas();
      });
  },
  { immediate: true },
);

watch([() => rotation, () => cropRect, canvasRef], drawCanvas);
onBeforeUnmount(() => {
  if (canvasRef.value) releaseCanvas(canvasRef.value);
  loadedImage = null;
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col rounded-lg border border-border bg-surface">
    <div
      class="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs text-ink-secondary"
    >
      <span class="truncate">{{ cropRect ? 'Region crop active' : caption }}</span>
      <UiButton v-if="cropRect" variant="ghost" compact :disabled @click="clearCrop">
        Clear crop
      </UiButton>
    </div>
    <div
      class="flex min-h-60 flex-1 items-center justify-center overflow-hidden bg-surface-subtle p-3"
    >
      <canvas
        ref="canvasRef"
        role="img"
        aria-label="OCR source preview and optional region crop canvas"
        class="max-h-96 max-w-full cursor-crosshair touch-none rounded border border-border bg-surface object-contain"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="finishDrag"
        @pointercancel="finishDrag"
      />
    </div>
  </div>
</template>
