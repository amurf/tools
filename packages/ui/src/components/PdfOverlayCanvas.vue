<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  moveOverlayRect,
  resizeOverlayRect,
  type NormalizedBox,
  type OverlayBoxBounds,
  type OverlayPoint,
  type OverlayViewportSize,
} from '@suite/core';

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

interface ActiveDragState {
  readonly mode: 'move' | 'resize';
  readonly id: string;
  readonly startPointer: OverlayPoint;
  readonly startRect: NormalizedBox;
  readonly aspectRatio: number;
  readonly lockAspect: boolean;
  latestRect: NormalizedBox;
  moved: boolean;
}

let dragState: ActiveDragState | null = null;

function redraw(): void {
  const canvas = canvasRef.value;
  if (!canvas || !pageImage) return;
  draw(canvas, pageImage);
}

function getPointerInfo(event: PointerEvent): {
  readonly point: OverlayPoint;
  readonly viewport: OverlayViewportSize;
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

  let nextRect: NormalizedBox;
  if (dragState.mode === 'move') {
    const dx = info.point.x - dragState.startPointer.x;
    const dy = info.point.y - dragState.startPointer.y;
    nextRect = moveOverlayRect(dragState.startRect, dx, dy, bounds);
  } else {
    const pageAspect = info.viewport.width / Math.max(1, info.viewport.height);
    nextRect = resizeOverlayRect(dragState.startRect, info.point.x, info.point.y, {
      ...bounds,
      aspectRatio: dragState.aspectRatio,
      pageAspectRatio: pageAspect,
      lockAspect: dragState.lockAspect,
    });
  }

  dragState.latestRect = nextRect;
  dragState.moved = true;
  emit('previewRect', { id: dragState.id, rect: nextRect });
}

function finishPointer(): void {
  if (!dragState) return;
  const finished = dragState;
  dragState = null;
  if (finished.moved) {
    emit('commitRect', { id: finished.id, rect: finished.latestRect });
  }
}

watch(
  () => [pageImage, renderKey] as const,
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
