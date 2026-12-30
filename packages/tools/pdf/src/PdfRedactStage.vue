<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { clampNumber, releaseCanvas } from '@tools/core';
import { UiButton } from '@tools/ui';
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

const canvasRef = ref<HTMLCanvasElement | null>(null);
const draftBox = ref<RedactionBox | null>(null);
let dragStart: { readonly x: number; readonly y: number } | null = null;

const toolbarActions = computed(
  () =>
    [
      {
        label: 'Prev',
        variant: 'outline' as const,
        disabled: pageIndex === 0,
        onClick: () => emit('prev'),
      },
      {
        label: 'Next',
        variant: 'outline' as const,
        disabled: pageIndex >= pageCount - 1,
        onClick: () => emit('next'),
      },
      {
        label: 'Undo box',
        variant: 'outline' as const,
        disabled: page.redactions.length === 0,
        onClick: () => emit('undoRedaction'),
      },
      {
        label: 'Clear boxes',
        variant: 'ghost' as const,
        disabled: page.redactions.length === 0,
        onClick: () => emit('clearRedactions'),
      },
    ] as const,
);

function draw(): void {
  const c = canvasRef.value;
  if (!c || !previewImage || previewImage.naturalWidth <= 0 || previewImage.naturalHeight <= 0)
    return;
  [c.width, c.height] = [previewImage.naturalWidth, previewImage.naturalHeight];
  const ctx = c.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.drawImage(previewImage, 0, 0, c.width, c.height);
  ctx.fillStyle = '#000000';
  for (const b of page.redactions)
    ctx.fillRect(b.x * c.width, b.y * c.height, b.width * c.width, b.height * c.height);
  const live = draftBox.value;
  if (!live) return;
  const [x, y, w, h] = [
    live.x * c.width,
    live.y * c.height,
    live.width * c.width,
    live.height * c.height,
  ];
  ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#fafafa';
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
}

function getPt(e: PointerEvent): { x: number; y: number } | null {
  const r = canvasRef.value?.getBoundingClientRect();
  return !r || r.width <= 0 || r.height <= 0
    ? null
    : {
        x: clampNumber((e.clientX - r.left) / r.width, 0, 1),
        y: clampNumber((e.clientY - r.top) / r.height, 0, 1),
      };
}

function onDown(e: PointerEvent): void {
  const pt = getPt(e);
  if (!pt) return;
  dragStart = pt;
  draftBox.value = { id: 'draft', x: pt.x, y: pt.y, width: 0, height: 0 };
  canvasRef.value?.setPointerCapture(e.pointerId);
}

function onMove(e: PointerEvent): void {
  const pt = dragStart ? getPt(e) : null;
  if (!dragStart || !pt) return;
  draftBox.value = {
    id: 'draft',
    x: Math.min(dragStart.x, pt.x),
    y: Math.min(dragStart.y, pt.y),
    width: Math.abs(pt.x - dragStart.x),
    height: Math.abs(pt.y - dragStart.y),
  };
  draw();
}

function finishDrag(e?: PointerEvent): void {
  if (!dragStart && !draftBox.value) return;
  const start = dragStart;
  const pt = e && start ? getPt(e) : null;
  [dragStart, draftBox.value] = [null, null];
  if (start && pt) {
    const [width, height] = [Math.abs(pt.x - start.x), Math.abs(pt.y - start.y)];
    if (width >= 0.01 && height >= 0.01)
      emit('addRedaction', {
        x: Math.min(start.x, pt.x),
        y: Math.min(start.y, pt.y),
        width,
        height,
      });
  }
  draw();
}

watch(
  () => [loading, previewImage, page.redactions, draftBox.value] as const,
  async () => {
    if (loading) return;
    await nextTick();
    draw();
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  if (canvasRef.value) releaseCanvas(canvasRef.value);
});
</script>

<template>
  <div class="flex flex-1 flex-col rounded-lg border border-border-strong bg-surface">
    <div
      class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs"
    >
      <div class="flex items-center gap-2 tabular-nums">
        <span class="font-medium text-ink"
          >Redacting Page {{ pageIndex + 1 }} of {{ pageCount }}</span
        >
        <span class="font-mono text-ink-muted tabular-nums">
          ({{ page.redactions.length }} {{ page.redactions.length === 1 ? 'box' : 'boxes' }})
        </span>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <UiButton
          v-for="act in toolbarActions"
          :key="act.label"
          :variant="act.variant"
          compact
          :disabled="act.disabled"
          @click="act.onClick"
        >
          {{ act.label }}
        </UiButton>
      </div>
    </div>

    <div
      class="ui-checker-backdrop flex min-h-80 flex-1 items-center justify-center overflow-auto p-4"
    >
      <p v-if="loading" class="font-mono text-xs text-ink-secondary">
        Rendering page for redaction…
      </p>
      <canvas
        v-else
        ref="canvasRef"
        role="img"
        :aria-label="`Redaction canvas for page ${pageIndex + 1}`"
        class="max-h-[60dvh] max-w-full cursor-crosshair touch-none rounded border border-border bg-paper"
        @pointerdown="onDown"
        @pointermove="onMove"
        @pointerup="finishDrag"
        @pointercancel="finishDrag()"
      />
    </div>

    <p class="border-t border-border px-3 py-2 text-xs text-ink-secondary">
      Drag to draw solid black redaction boxes. On export, redacted pages are rasterized and
      flattened so underlying text is permanently destroyed.
    </p>
  </div>
</template>
