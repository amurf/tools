<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { releaseCanvas } from '@tools/core';
import {
  clampFraming,
  drawBiometricOverlay,
  hasLightingAdjustments,
  renderPassportPhotoToCanvas,
  renderPrintSheetToCanvas,
} from './passport-render.ts';
import type { PassportWorkbench } from './usePassportWorkbench.ts';

const { wb } = defineProps<{ wb: PassportWorkbench }>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const activePointers = new Map<number, { x: number; y: number }>();
let lastSinglePos: { x: number; y: number } | null = null;
let lastPinchDist = 0;

const releaseCanvasEl = (): void => {
  if (canvasRef.value) releaseCanvas(canvasRef.value);
};

function redraw(): void {
  const canvas = canvasRef.value;
  const source = wb.workingSource.value;
  if (!canvas || !source) {
    releaseCanvasEl();
    return;
  }
  const dims = wb.activeDims.value;
  const renderPhoto = (target: HTMLCanvasElement, w: number, h: number) =>
    renderPassportPhotoToCanvas(target, source, w, h, wb.framing.value, wb.lighting.value, {
      showOriginal: wb.comparingOriginal.value,
    });

  if (wb.mode.value === 'single') {
    const s = Math.min(1.2, 720 / Math.max(dims.widthPx, dims.heightPx));
    renderPhoto(
      canvas,
      Math.max(120, Math.round(dims.widthPx * s)),
      Math.max(120, Math.round(dims.heightPx * s)),
    );
    if (wb.showOverlay.value && !wb.comparingOriginal.value) {
      const ctx = canvas.getContext('2d');
      if (ctx)
        drawBiometricOverlay(ctx, canvas.width, canvas.height, wb.activePreset.value.biometrics);
    }
    return;
  }

  const layout = wb.sheetLayout.value;
  const photoCanvas = document.createElement('canvas');
  try {
    const s = Math.min(0.45, 760 / Math.max(layout.sheet.widthPx, layout.sheet.heightPx));
    renderPhoto(
      photoCanvas,
      Math.max(40, Math.round(dims.widthPx * s)),
      Math.max(40, Math.round(dims.heightPx * s)),
    );
    renderPrintSheetToCanvas(
      canvas,
      photoCanvas,
      {
        ...layout,
        sheet: {
          ...layout.sheet,
          widthPx: Math.max(180, Math.round(layout.sheet.widthPx * s)),
          heightPx: Math.max(180, Math.round(layout.sheet.heightPx * s)),
        },
        tiles: layout.tiles.map((t) => ({
          x: Math.round(t.x * s),
          y: Math.round(t.y * s),
          width: Math.max(1, Math.round(t.width * s)),
          height: Math.max(1, Math.round(t.height * s)),
        })),
      },
      { showCropMarks: wb.showCropMarks.value },
    );
  } finally {
    releaseCanvas(photoCanvas);
  }
}

const pinchDist = (): number => {
  const [a, b] = [...activePointers.values()];
  return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
};

function onPointerDown(e: PointerEvent): void {
  if (wb.mode.value !== 'single' || !canvasRef.value) return;
  canvasRef.value.setPointerCapture(e.pointerId);
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  lastSinglePos = activePointers.size === 1 ? { x: e.clientX, y: e.clientY } : null;
  lastPinchDist = activePointers.size === 2 ? pinchDist() : 0;
}

function onPointerMove(e: PointerEvent): void {
  if (wb.mode.value !== 'single' || !activePointers.has(e.pointerId) || !canvasRef.value) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (activePointers.size === 1 && lastSinglePos) {
    const r = canvasRef.value.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    wb.framing.value = clampFraming({
      ...wb.framing.value,
      panX: wb.framing.value.panX + (e.clientX - lastSinglePos.x) / r.width,
      panY: wb.framing.value.panY + (e.clientY - lastSinglePos.y) / r.height,
    });
    lastSinglePos = { x: e.clientX, y: e.clientY };
  } else if (activePointers.size === 2) {
    const next = pinchDist();
    if (lastPinchDist > 4 && next > 4) {
      wb.framing.value = clampFraming({
        ...wb.framing.value,
        zoom: wb.framing.value.zoom * (next / lastPinchDist),
      });
      lastPinchDist = next;
    }
  }
}

function onPointerUp(e: PointerEvent): void {
  activePointers.delete(e.pointerId);
  const [rem] = [...activePointers.values()];
  lastSinglePos = activePointers.size === 1 && rem ? { ...rem } : null;
  lastPinchDist = 0;
}

function onWheel(e: WheelEvent): void {
  if (wb.mode.value !== 'single') return;
  e.preventDefault();
  wb.framing.value = clampFraming({
    ...wb.framing.value,
    zoom: Number((wb.framing.value.zoom + (e.deltaY < 0 ? 0.08 : -0.08)).toFixed(2)),
  });
}

watch(wb.mode, () => {
  activePointers.clear();
  lastSinglePos = null;
  lastPinchDist = 0;
});
watch(
  [
    canvasRef,
    wb.workingSource,
    wb.mode,
    wb.activeDims,
    wb.activePreset,
    wb.framing,
    wb.lighting,
    wb.comparingOriginal,
    wb.showOverlay,
    wb.sheetLayout,
    wb.showCropMarks,
  ],
  redraw,
  { immediate: true, flush: 'post' },
);
onBeforeUnmount(() => {
  activePointers.clear();
  releaseCanvasEl();
});

defineExpose({ releaseCanvas: releaseCanvasEl });
</script>

<template>
  <div class="flex flex-1 flex-col gap-3">
    <div
      class="relative flex min-h-[320px] flex-1 items-center justify-center rounded-lg border border-border bg-surface-subtle p-4 sm:p-6"
    >
      <canvas
        ref="canvasRef"
        role="img"
        :aria-label="
          wb.mode.value === 'single'
            ? `Passport photo framing canvas (${wb.activeDims.value.widthPx} by ${wb.activeDims.value.heightPx} pixels at 300 DPI). Drag to reposition or scroll to zoom.`
            : `Print sheet preview showing ${wb.sheetLayout.value.count} photos tiled on ${wb.sheetLayout.value.sheet.label} at 300 DPI.`
        "
        class="max-h-[60dvh] max-w-full rounded border border-border-strong bg-paper shadow-sm touch-none"
        :class="wb.mode.value === 'single' ? 'cursor-grab active:cursor-grabbing' : ''"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @wheel="onWheel"
      />
    </div>

    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
      <p v-if="wb.mode.value === 'single'" class="text-ink-secondary">
        {{ wb.activePreset.value.biometrics.note }}
        <span class="mx-1.5 text-border-strong" aria-hidden="true">·</span>
        <span
          class="font-mono tabular-nums"
          :class="wb.dpiStatus.value.isLowResolution ? 'text-warning' : 'text-ink-muted'"
        >
          {{ wb.dpiStatus.value.effectiveDpi }} DPI source
        </span>
      </p>
      <p v-else class="font-mono tabular-nums text-ink-secondary">
        {{ wb.sheetLayout.value.count }}× photos on {{ wb.sheetLayout.value.sheet.label }} ({{
          wb.sheetLayout.value.sheet.widthPx
        }}×{{ wb.sheetLayout.value.sheet.heightPx }} px · 300 DPI)
      </p>

      <div class="flex flex-wrap items-center gap-2">
        <span v-if="wb.scaledForMobile.value" class="font-mono text-[11px] text-ink-muted">
          Scaled for mobile memory
        </span>
        <button
          v-if="wb.mode.value === 'single' && hasLightingAdjustments(wb.lighting.value)"
          type="button"
          class="inline-flex min-h-11 items-center rounded border border-border bg-surface px-2.5 text-[11px] font-medium text-ink-secondary hover:border-border-strong hover:text-ink cursor-pointer md:min-h-7"
          @pointerdown="wb.comparingOriginal.value = true"
          @pointerup="wb.comparingOriginal.value = false"
          @pointerleave="wb.comparingOriginal.value = false"
          @pointercancel="wb.comparingOriginal.value = false"
        >
          {{ wb.comparingOriginal.value ? 'Showing original' : 'Hold to compare (Space)' }}
        </button>
      </div>
    </div>

    <p
      v-if="wb.dpiStatus.value.isLowResolution"
      role="status"
      class="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs tabular-nums text-warning"
    >
      Photo may print softly ({{ wb.dpiStatus.value.effectiveDpi }} DPI) — move closer or use a
      higher-res image.
    </p>
  </div>
</template>
