<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import {
  clampNumber,
  moveOverlayRect,
  releaseCanvas,
  resizeOverlayRect,
  type NormalizedBox,
  type OverlayPoint,
} from '@tools/core';
import type {
  PdfOverlayActiveDrag,
  PdfOverlayCanvasBinding,
} from '../composables/usePdfOverlayEditor.ts';

const {
  editor,
  ariaLabel,
  redrawDeps = undefined,
  draw,
} = defineProps<{
  editor: PdfOverlayCanvasBinding;
  ariaLabel: string;
  redrawDeps?: unknown;
  draw: (canvas: HTMLCanvasElement, pageImage: HTMLImageElement) => void;
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);

let dragState:
  | (PdfOverlayActiveDrag & {
      readonly startPointer: OverlayPoint;
      latestRect: NormalizedBox;
      moved: boolean;
    })
  | null = null;

function redraw(): void {
  if (canvasRef.value && editor.pageImage.value) {
    draw(canvasRef.value, editor.pageImage.value);
  }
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
  const drag = editor.handlePointerDown(info.point, info.viewport);
  if (!drag) return;
  dragState = {
    ...drag,
    startPointer: info.point,
    startRect: { ...drag.startRect },
    latestRect: { ...drag.startRect },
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
          editor.bounds,
        )
      : resizeOverlayRect(dragState.startRect, info.point.x, info.point.y, {
          ...editor.bounds,
          aspectRatio: dragState.aspectRatio,
          pageAspectRatio: info.viewport.width / Math.max(1, info.viewport.height),
          lockAspect: dragState.lockAspect,
        });
  dragState.latestRect = nextRect;
  dragState.moved = true;
  editor.previewDragRect(dragState.id, nextRect);
}

function finishPointer(): void {
  if (!dragState) return;
  const finished = dragState;
  dragState = null;
  if (finished.moved) editor.commitDragRect(finished.id, finished.latestRect);
}

watch(canvasRef, (_next, prev) => {
  if (prev) releaseCanvas(prev);
});
watch(
  () => [editor.pageImage.value, editor.pageLoading.value] as const,
  () => {
    dragState = null;
  },
);
watch(
  () => [editor.pageImage.value, editor.renderState.value, redrawDeps, canvasRef.value] as const,
  redraw,
  { deep: true, immediate: true, flush: 'post' },
);
onBeforeUnmount(() => {
  dragState = null;
  if (canvasRef.value) releaseCanvas(canvasRef.value);
});
defineExpose({ redraw });
</script>

<template>
  <div
    class="relative flex min-h-80 flex-1 items-center justify-center overflow-auto rounded-lg border border-border bg-surface-subtle p-3 sm:p-5"
  >
    <p v-if="editor.pageLoading.value" role="status" class="text-xs text-ink-muted">
      Rendering page locally…
    </p>
    <canvas
      v-else-if="editor.pageImage.value"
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
