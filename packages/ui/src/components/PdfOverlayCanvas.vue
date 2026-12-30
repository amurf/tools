<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import {
  clampNumber,
  moveOverlayRect,
  releaseCanvas,
  resizeOverlayRect,
  type NormalizedBox,
  type OverlayBoxBounds,
  type OverlayPoint,
  type OverlayViewportSize,
} from '@tools/core';

export type PdfOverlayPointerAction =
  | {
      readonly kind: 'drag';
      readonly mode: 'move' | 'resize';
      readonly id: string;
      readonly startRect: NormalizedBox;
      readonly aspectRatio: number;
      readonly lockAspect: boolean;
    }
  | { readonly kind: 'handled' };

const {
  pageImage,
  ariaLabel,
  loading = false,
  renderKey,
  bounds,
  draw,
  onPointerDownHit,
} = defineProps<{
  pageImage: HTMLImageElement | null;
  ariaLabel: string;
  loading?: boolean;
  renderKey: unknown;
  bounds: OverlayBoxBounds;
  draw: (canvas: HTMLCanvasElement, pageImage: HTMLImageElement) => void;
  onPointerDownHit: (point: OverlayPoint, viewport: OverlayViewportSize) => PdfOverlayPointerAction;
}>();

const emit = defineEmits<{
  previewRect: [payload: { readonly id: string; readonly rect: NormalizedBox }];
  commitRect: [payload: { readonly id: string; readonly rect: NormalizedBox }];
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);

let dragState: {
  readonly mode: 'move' | 'resize';
  readonly id: string;
  readonly startPointer: OverlayPoint;
  readonly startRect: NormalizedBox;
  readonly aspectRatio: number;
  readonly lockAspect: boolean;
  latestRect: NormalizedBox;
  moved: boolean;
} | null = null;

function redraw(): void {
  if (canvasRef.value && pageImage) draw(canvasRef.value, pageImage);
}

function getPointerInfo(event: PointerEvent) {
  const rect = canvasRef.value?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  return {
    point: {
      x: clampNumber((event.clientX - rect.left) / rect.width, 0, 1),
      y: clampNumber((event.clientY - rect.top) / rect.height, 0, 1),
    },
    viewport: { width: rect.width, height: rect.height },
  };
}

function onPointerDown(event: PointerEvent): void {
  const info = getPointerInfo(event);
  if (!info) return;
  const action = onPointerDownHit(info.point, info.viewport);
  if (action.kind !== 'drag') return;
  dragState = {
    mode: action.mode,
    id: action.id,
    startPointer: info.point,
    startRect: { ...action.startRect },
    aspectRatio: action.aspectRatio,
    lockAspect: action.lockAspect,
    latestRect: { ...action.startRect },
    moved: false,
  };
  canvasRef.value?.setPointerCapture(event.pointerId);
}

function onPointerMove(event: PointerEvent): void {
  if (!dragState) return;
  const info = getPointerInfo(event);
  if (!info) return;
  const nextRect =
    dragState.mode === 'move'
      ? moveOverlayRect(
          dragState.startRect,
          info.point.x - dragState.startPointer.x,
          info.point.y - dragState.startPointer.y,
          bounds,
        )
      : resizeOverlayRect(dragState.startRect, info.point.x, info.point.y, {
          ...bounds,
          aspectRatio: dragState.aspectRatio,
          pageAspectRatio: info.viewport.width / Math.max(1, info.viewport.height),
          lockAspect: dragState.lockAspect,
        });
  dragState.latestRect = nextRect;
  dragState.moved = true;
  emit('previewRect', { id: dragState.id, rect: nextRect });
}

function finishPointer(): void {
  if (!dragState) return;
  const finished = dragState;
  dragState = null;
  if (finished.moved) emit('commitRect', { id: finished.id, rect: finished.latestRect });
}

watch(() => [pageImage, renderKey, canvasRef.value] as const, redraw, {
  deep: true,
  immediate: true,
  flush: 'post',
});
onBeforeUnmount(() => {
  if (canvasRef.value) releaseCanvas(canvasRef.value);
});
defineExpose({ redraw });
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
      :aria-label
      tabindex="0"
      class="block max-h-[66dvh] max-w-full touch-none rounded border border-border-strong bg-paper shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="finishPointer"
      @pointercancel="finishPointer"
    />
    <p v-else class="text-xs text-ink-muted">No page preview available.</p>
  </div>
</template>
