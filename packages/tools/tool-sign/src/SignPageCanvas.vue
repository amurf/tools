<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { NormalizedBox } from '@suite/core';
import { drawSignStageCanvas } from './sign-canvas.ts';
import {
  applyStampResize,
  hitTestPageStamps,
  moveStampRect,
  type PlacedStamp,
} from './sign-types.ts';

const {
  pageImage,
  pageNumber,
  pageStamps,
  selectedStampId,
  stampImages,
  loading = false,
} = defineProps<{
  pageImage: HTMLImageElement | null;
  pageNumber: number;
  pageStamps: readonly PlacedStamp[];
  selectedStampId: string | null;
  stampImages: ReadonlyMap<string, HTMLImageElement>;
  loading?: boolean;
}>();

const emit = defineEmits<{
  select: [stampId: string | null];
  previewRect: [payload: { readonly stampId: string; readonly rect: NormalizedBox }];
  commitRect: [payload: { readonly stampId: string; readonly rect: NormalizedBox }];
  deleteStamp: [stampId: string];
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);

interface DragState {
  readonly mode: 'move' | 'resize';
  readonly stampId: string;
  readonly startPointer: { readonly x: number; readonly y: number };
  readonly startRect: NormalizedBox;
  readonly aspectRatio: number;
  readonly lockAspect: boolean;
  latestRect: NormalizedBox;
  moved: boolean;
}

let dragState: DragState | null = null;

const canvasAriaLabel = computed(
  () =>
    `PDF page ${pageNumber} signing canvas with ${pageStamps.length} placed stamp${pageStamps.length === 1 ? '' : 's'}`,
);

function redraw(): void {
  const canvas = canvasRef.value;
  if (!canvas || !pageImage) return;
  drawSignStageCanvas({
    canvas,
    pageImage,
    pageStamps,
    selectedStampId,
    stampImages,
  });
}

function getPointerInfo(event: PointerEvent): {
  readonly point: { readonly x: number; readonly y: number };
  readonly viewport: { readonly width: number; readonly height: number };
} | null {
  const canvas = canvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    point: {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    },
    viewport: {
      width: rect.width,
      height: rect.height,
    },
  };
}

function onPointerDown(event: PointerEvent): void {
  const info = getPointerInfo(event);
  if (!info) return;

  const hit = hitTestPageStamps(pageStamps, selectedStampId, info.point, info.viewport);
  if (!hit) {
    emit('select', null);
    return;
  }

  if (hit.target === 'delete') {
    emit('deleteStamp', hit.stampId);
    return;
  }

  const stamp = pageStamps.find((entry) => entry.id === hit.stampId);
  if (!stamp) return;

  emit('select', stamp.id);
  dragState = {
    mode: hit.target,
    stampId: stamp.id,
    startPointer: info.point,
    startRect: { ...stamp.rect },
    aspectRatio: stamp.aspectRatio,
    lockAspect: stamp.kind === 'image',
    latestRect: { ...stamp.rect },
    moved: false,
  };
  canvasRef.value?.setPointerCapture(event.pointerId);
}

function onPointerMove(event: PointerEvent): void {
  if (!dragState) return;
  const info = getPointerInfo(event);
  if (!info) return;

  let nextRect: NormalizedBox;
  if (dragState.mode === 'move') {
    const dx = info.point.x - dragState.startPointer.x;
    const dy = info.point.y - dragState.startPointer.y;
    nextRect = moveStampRect(dragState.startRect, dx, dy);
  } else {
    const pageAspect = info.viewport.width / Math.max(1, info.viewport.height);
    nextRect = applyStampResize(dragState.startRect, info.point.x, info.point.y, {
      aspectRatio: dragState.aspectRatio,
      pageAspectRatio: pageAspect,
      lockAspect: dragState.lockAspect,
    });
  }

  dragState.latestRect = nextRect;
  dragState.moved = true;
  emit('previewRect', { stampId: dragState.stampId, rect: nextRect });
}

function finishPointer(): void {
  if (!dragState) return;
  const finished = dragState;
  dragState = null;
  if (finished.moved) {
    emit('commitRect', { stampId: finished.stampId, rect: finished.latestRect });
  }
}

watch(
  () => [pageImage, pageStamps, selectedStampId, stampImages.size] as const,
  async () => {
    await nextTick();
    redraw();
  },
  { deep: true, immediate: true },
);

onBeforeUnmount(() => {
  const canvas = canvasRef.value;
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
});

defineExpose({
  redraw,
});
</script>

<template>
  <div
    class="relative flex min-h-80 flex-1 items-center justify-center overflow-auto rounded-lg border border-border bg-surface-subtle p-3 sm:p-5"
  >
    <p v-if="loading" role="status" class="text-xs text-ink-muted">Rendering page locally…</p>
    <canvas
      v-else-if="pageImage"
      ref="canvasRef"
      role="img"
      :aria-label="canvasAriaLabel"
      tabindex="0"
      class="block max-h-[66dvh] max-w-full touch-none rounded border border-border-strong bg-white shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="finishPointer"
      @pointercancel="finishPointer"
    />
    <p v-else class="text-xs text-ink-muted">No page preview available.</p>
  </div>
</template>
