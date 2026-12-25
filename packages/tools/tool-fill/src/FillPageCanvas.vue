<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { NormalizedBox } from '@suite/core';
import { drawFillStageCanvas } from './fill-canvas.ts';
import type { AcroFormFieldDescriptor, FillAnnotation, FormFieldValues } from './fill-engine.ts';
import { hitTestFillPage, moveFillRect, resizeFillRect, type FillToolMode } from './fill-state.ts';

const {
  pageImage,
  pageIndex,
  pageVisualHeightPt,
  fields,
  fieldValues,
  selectedFieldName,
  annotations,
  selectedAnnotationId,
  signatureImages,
  toolMode,
  loading = false,
} = defineProps<{
  pageImage: HTMLImageElement | null;
  pageIndex: number;
  pageVisualHeightPt: number;
  fields: readonly AcroFormFieldDescriptor[];
  fieldValues: FormFieldValues;
  selectedFieldName: string | null;
  annotations: readonly FillAnnotation[];
  selectedAnnotationId: string | null;
  signatureImages: ReadonlyMap<string, HTMLImageElement>;
  toolMode: FillToolMode;
  loading?: boolean;
}>();

const emit = defineEmits<{
  selectField: [payload: { readonly fieldName: string; readonly optionValue?: string }];
  selectAnnotation: [annotationId: string | null];
  placeAtPoint: [point: { readonly x: number; readonly y: number }];
  previewRect: [payload: { readonly annotationId: string; readonly rect: NormalizedBox }];
  commitRect: [payload: { readonly annotationId: string; readonly rect: NormalizedBox }];
  deleteAnnotation: [annotationId: string];
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);

interface DragState {
  readonly mode: 'move' | 'resize';
  readonly annotationId: string;
  readonly startPointer: { readonly x: number; readonly y: number };
  readonly startRect: NormalizedBox;
  readonly aspectRatio: number;
  readonly lockAspect: boolean;
  latestRect: NormalizedBox;
  moved: boolean;
}

let dragState: DragState | null = null;

const pageAnnotationsCount = computed(
  () => annotations.filter((ann) => ann.pageIndex === pageIndex).length,
);

const pageFieldsCount = computed(
  () => fields.filter((f) => f.widgets.some((w) => w.pageIndex === pageIndex)).length,
);

const canvasAriaLabel = computed(
  () =>
    `PDF page ${pageIndex + 1} form canvas with ${pageFieldsCount.value} form field${pageFieldsCount.value === 1 ? '' : 's'} and ${pageAnnotationsCount.value} annotation${pageAnnotationsCount.value === 1 ? '' : 's'}`,
);

function redraw(): void {
  const canvas = canvasRef.value;
  if (!canvas || !pageImage) return;
  drawFillStageCanvas({
    canvas,
    pageImage,
    pageIndex,
    pageVisualHeightPt,
    fields,
    fieldValues,
    selectedFieldName,
    annotations,
    selectedAnnotationId,
    signatureImages,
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

  const hit = hitTestFillPage({
    pageIndex,
    point: info.point,
    viewport: info.viewport,
    annotations,
    selectedAnnotationId,
    fields,
  });

  if (hit?.kind === 'annotation-delete') {
    emit('deleteAnnotation', hit.annotationId);
    return;
  }

  if (hit?.kind === 'annotation-move' || hit?.kind === 'annotation-resize') {
    const ann = annotations.find((entry) => entry.id === hit.annotationId);
    if (!ann) return;
    emit('selectAnnotation', ann.id);
    dragState = {
      mode: hit.kind === 'annotation-resize' ? 'resize' : 'move',
      annotationId: ann.id,
      startPointer: info.point,
      startRect: { ...ann.rect },
      aspectRatio: ann.kind === 'signature' ? ann.aspectRatio : 1,
      lockAspect: ann.kind === 'signature' || ann.kind === 'mark',
      latestRect: { ...ann.rect },
      moved: false,
    };
    canvasRef.value?.setPointerCapture(event.pointerId);
    return;
  }

  // In placement modes (text, check, cross, bullet, date), clicking empty space or over form places annotation
  if (
    toolMode === 'text' ||
    toolMode === 'check' ||
    toolMode === 'cross' ||
    toolMode === 'bullet' ||
    toolMode === 'date'
  ) {
    emit('placeAtPoint', info.point);
    return;
  }

  if (hit?.kind === 'field') {
    emit('selectField', {
      fieldName: hit.fieldName,
      ...(hit.optionValue !== undefined ? { optionValue: hit.optionValue } : {}),
    });
    return;
  }

  emit('selectAnnotation', null);
}

function onPointerMove(event: PointerEvent): void {
  if (!dragState) return;
  const info = getPointerInfo(event);
  if (!info) return;

  let nextRect: NormalizedBox;
  if (dragState.mode === 'move') {
    const dx = info.point.x - dragState.startPointer.x;
    const dy = info.point.y - dragState.startPointer.y;
    nextRect = moveFillRect(dragState.startRect, dx, dy);
  } else {
    const pageAspect = info.viewport.width / Math.max(1, info.viewport.height);
    nextRect = resizeFillRect(dragState.startRect, info.point.x, info.point.y, {
      aspectRatio: dragState.aspectRatio,
      pageAspectRatio: pageAspect,
      lockAspect: dragState.lockAspect,
    });
  }

  dragState.latestRect = nextRect;
  dragState.moved = true;
  emit('previewRect', { annotationId: dragState.annotationId, rect: nextRect });
}

function finishPointer(): void {
  if (!dragState) return;
  const finished = dragState;
  dragState = null;
  if (finished.moved) {
    emit('commitRect', { annotationId: finished.annotationId, rect: finished.latestRect });
  }
}

watch(
  () =>
    [
      pageImage,
      pageIndex,
      fields,
      fieldValues,
      selectedFieldName,
      annotations,
      selectedAnnotationId,
      signatureImages.size,
    ] as const,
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
      class="block max-h-[66dvh] max-w-full touch-none rounded border border-border-strong bg-paper shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="finishPointer"
      @pointercancel="finishPointer"
    />
    <p v-else class="text-xs text-ink-muted">No page preview available.</p>
  </div>
</template>
