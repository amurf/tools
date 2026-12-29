<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { releaseCanvas } from '@suite/core';
import { SuiteButton } from '@suite/ui';
import type { RedactionBox } from './pdf-engine.ts';
import type { PageDisplayItem } from './usePdfWorkbench.ts';

const {
  page,
  pageIndex,
  pageCount,
  previewImage,
  loading = false,
} = defineProps<{
  page: PageDisplayItem;
  pageIndex: number;
  pageCount: number;
  previewImage: HTMLImageElement | null;
  loading?: boolean;
}>();

const emit = defineEmits<{
  prev: [];
  next: [];
  addRedaction: [box: Omit<RedactionBox, 'id'>];
  undoRedaction: [];
  clearRedactions: [];
}>();

const redactCanvasRef = ref<HTMLCanvasElement | null>(null);
const draftBox = ref<RedactionBox | null>(null);
let redactDragStart: { readonly x: number; readonly y: number } | null = null;

function drawRedactCanvas(): void {
  const canvas = redactCanvasRef.value;
  if (!canvas || !previewImage) return;
  if (previewImage.naturalWidth <= 0 || previewImage.naturalHeight <= 0) return;

  canvas.width = previewImage.naturalWidth;
  canvas.height = previewImage.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(previewImage, 0, 0, canvas.width, canvas.height);

  // Draw committed solid black redaction boxes
  ctx.fillStyle = '#000000';
  for (const box of page.redactions) {
    ctx.fillRect(
      box.x * canvas.width,
      box.y * canvas.height,
      box.width * canvas.width,
      box.height * canvas.height,
    );
  }

  // Draw live drag box preview
  const live = draftBox.value;
  if (live) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.fillRect(
      live.x * canvas.width,
      live.y * canvas.height,
      live.width * canvas.width,
      live.height * canvas.height,
    );
    ctx.strokeStyle = '#fafafa';
    ctx.lineWidth = 2;
    ctx.strokeRect(
      live.x * canvas.width,
      live.y * canvas.height,
      live.width * canvas.width,
      live.height * canvas.height,
    );
  }
}

function getNormalizedCanvasPoint(event: PointerEvent): { x: number; y: number } | null {
  const canvas = redactCanvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
  };
}

function onRedactPointerDown(event: PointerEvent): void {
  const pt = getNormalizedCanvasPoint(event);
  if (!pt) return;
  redactDragStart = pt;
  draftBox.value = { id: 'draft', x: pt.x, y: pt.y, width: 0, height: 0 };
  redactCanvasRef.value?.setPointerCapture(event.pointerId);
}

function onRedactPointerMove(event: PointerEvent): void {
  if (!redactDragStart) return;
  const pt = getNormalizedCanvasPoint(event);
  if (!pt) return;
  draftBox.value = {
    id: 'draft',
    x: Math.min(redactDragStart.x, pt.x),
    y: Math.min(redactDragStart.y, pt.y),
    width: Math.abs(pt.x - redactDragStart.x),
    height: Math.abs(pt.y - redactDragStart.y),
  };
  drawRedactCanvas();
}

function onRedactPointerUp(event: PointerEvent): void {
  if (!redactDragStart) return;
  const pt = getNormalizedCanvasPoint(event);
  const start = redactDragStart;
  redactDragStart = null;
  draftBox.value = null;

  if (pt) {
    const width = Math.abs(pt.x - start.x);
    const height = Math.abs(pt.y - start.y);
    if (width >= 0.01 && height >= 0.01) {
      emit('addRedaction', {
        x: Math.min(start.x, pt.x),
        y: Math.min(start.y, pt.y),
        width,
        height,
      });
    }
  }
  drawRedactCanvas();
}

function onRedactPointerCancel(): void {
  if (!redactDragStart && !draftBox.value) return;
  redactDragStart = null;
  draftBox.value = null;
  drawRedactCanvas();
}

watch(
  () => [loading, previewImage, page.redactions, draftBox.value] as const,
  async () => {
    if (loading) return;
    await nextTick();
    drawRedactCanvas();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  const canvas = redactCanvasRef.value;
  if (canvas) {
    releaseCanvas(canvas);
  }
});
</script>

<template>
  <div class="flex flex-1 flex-col rounded-lg border border-border-strong bg-surface">
    <div
      class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs"
    >
      <div class="flex items-center gap-2 tabular-nums">
        <span class="font-medium text-ink">
          Redacting Page {{ pageIndex + 1 }} of {{ pageCount }}
        </span>
        <span class="font-mono text-ink-muted tabular-nums">
          ({{ page.redactions.length }} {{ page.redactions.length === 1 ? 'box' : 'boxes' }})
        </span>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <SuiteButton variant="outline" compact :disabled="pageIndex === 0" @click="emit('prev')">
          Prev
        </SuiteButton>
        <SuiteButton
          variant="outline"
          compact
          :disabled="pageIndex >= pageCount - 1"
          @click="emit('next')"
        >
          Next
        </SuiteButton>
        <SuiteButton
          variant="outline"
          compact
          :disabled="page.redactions.length === 0"
          @click="emit('undoRedaction')"
        >
          Undo box
        </SuiteButton>
        <SuiteButton
          variant="ghost"
          compact
          :disabled="page.redactions.length === 0"
          @click="emit('clearRedactions')"
        >
          Clear boxes
        </SuiteButton>
      </div>
    </div>

    <div
      class="suite-checker-backdrop flex min-h-80 flex-1 items-center justify-center overflow-auto p-4"
    >
      <p v-if="loading" class="font-mono text-xs text-ink-secondary">
        Rendering page for redaction…
      </p>
      <canvas
        v-else
        ref="redactCanvasRef"
        role="img"
        :aria-label="`Redaction canvas for page ${pageIndex + 1}`"
        class="max-h-[60dvh] max-w-full cursor-crosshair touch-none rounded border border-border bg-paper"
        @pointerdown="onRedactPointerDown"
        @pointermove="onRedactPointerMove"
        @pointerup="onRedactPointerUp"
        @pointercancel="onRedactPointerCancel"
      />
    </div>

    <p class="border-t border-border px-3 py-2 text-xs text-ink-secondary">
      Drag to draw solid black redaction boxes. On export, redacted pages are rasterized and
      flattened so underlying text is permanently destroyed.
    </p>
  </div>
</template>
