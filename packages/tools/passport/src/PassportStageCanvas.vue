<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { releaseCanvas } from '@tools/core';
import type {
  BiometricGuides,
  ResolvedPhotoDimensions,
  SheetTilingLayout,
} from './passport-presets.ts';
import {
  clampFraming,
  drawBiometricOverlay,
  hasLightingAdjustments,
  renderPassportPhotoToCanvas,
  renderPrintSheetToCanvas,
  type PassportFramingState,
  type PassportLightingState,
} from './passport-render.ts';

const {
  source,
  dims,
  biometrics,
  framing,
  lighting,
  mode,
  sheetLayout,
  showOverlay,
  showCropMarks,
  comparingOriginal,
  effectiveDpi,
  isLowResolution,
  scaledForMobile,
} = defineProps<{
  source: (CanvasImageSource & { readonly width: number; readonly height: number }) | null;
  dims: ResolvedPhotoDimensions;
  biometrics: BiometricGuides;
  framing: PassportFramingState;
  lighting: PassportLightingState;
  mode: 'single' | 'sheet';
  sheetLayout: SheetTilingLayout;
  showOverlay: boolean;
  showCropMarks: boolean;
  comparingOriginal: boolean;
  effectiveDpi: number;
  isLowResolution: boolean;
  scaledForMobile: boolean;
}>();

const emit = defineEmits<{
  'update:framing': [next: PassportFramingState];
  'update:comparingOriginal': [comparing: boolean];
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);

// Active pointer tracking for 1-finger pan and 2-finger pinch-zoom
const activePointers = new Map<number, { x: number; y: number }>();
let lastSinglePos: { x: number; y: number } | null = null;
let lastPinchDist = 0;

function releaseCanvasEl(): void {
  if (canvasRef.value) {
    releaseCanvas(canvasRef.value);
  }
}

function redraw(): void {
  const canvas = canvasRef.value;
  if (!canvas || !source) {
    releaseCanvasEl();
    return;
  }

  if (mode === 'single') {
    // Render at crisp display resolution proportional to exact preset aspect ratio
    const maxPreviewEdge = 720;
    const scale = Math.min(1.2, maxPreviewEdge / Math.max(dims.widthPx, dims.heightPx));
    const renderW = Math.max(120, Math.round(dims.widthPx * scale));
    const renderH = Math.max(120, Math.round(dims.heightPx * scale));

    renderPassportPhotoToCanvas(canvas, source, renderW, renderH, framing, lighting, {
      showOriginal: comparingOriginal,
    });

    if (showOverlay && !comparingOriginal) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        drawBiometricOverlay(ctx, canvas.width, canvas.height, biometrics);
      }
    }
    return;
  }

  // Print sheet live preview: render scaled sheet with exact proportional layout
  const photoCanvas = document.createElement('canvas');
  try {
    const sheetScale = Math.min(
      0.45,
      760 / Math.max(sheetLayout.sheet.widthPx, sheetLayout.sheet.heightPx),
    );
    const previewSheetW = Math.max(180, Math.round(sheetLayout.sheet.widthPx * sheetScale));
    const previewSheetH = Math.max(180, Math.round(sheetLayout.sheet.heightPx * sheetScale));
    const scaledTiles = sheetLayout.tiles.map((tile) => ({
      x: Math.round(tile.x * sheetScale),
      y: Math.round(tile.y * sheetScale),
      width: Math.max(1, Math.round(tile.width * sheetScale)),
      height: Math.max(1, Math.round(tile.height * sheetScale)),
    }));
    const previewPhotoW = Math.max(40, Math.round(dims.widthPx * sheetScale));
    const previewPhotoH = Math.max(40, Math.round(dims.heightPx * sheetScale));

    renderPassportPhotoToCanvas(
      photoCanvas,
      source,
      previewPhotoW,
      previewPhotoH,
      framing,
      lighting,
      {
        showOriginal: comparingOriginal,
      },
    );
    renderPrintSheetToCanvas(
      canvas,
      photoCanvas,
      {
        ...sheetLayout,
        sheet: {
          ...sheetLayout.sheet,
          widthPx: previewSheetW,
          heightPx: previewSheetH,
        },
        tiles: scaledTiles,
      },
      { showCropMarks },
    );
  } finally {
    photoCanvas.width = 0;
    photoCanvas.height = 0;
  }
}

function getPinchDistance(): number {
  const pts = [...activePointers.values()];
  if (pts.length < 2) return 0;
  const a = pts[0];
  const b = pts[1];
  if (!a || !b) return 0;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function onPointerDown(event: PointerEvent): void {
  if (mode !== 'single' || !canvasRef.value) return;
  canvasRef.value.setPointerCapture(event.pointerId);
  activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (activePointers.size === 1) {
    lastSinglePos = { x: event.clientX, y: event.clientY };
    lastPinchDist = 0;
  } else if (activePointers.size === 2) {
    lastSinglePos = null;
    lastPinchDist = getPinchDistance();
  }
}

function onPointerMove(event: PointerEvent): void {
  if (mode !== 'single' || !activePointers.has(event.pointerId) || !canvasRef.value) return;
  activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (activePointers.size === 1 && lastSinglePos) {
    const rect = canvasRef.value.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dx = (event.clientX - lastSinglePos.x) / rect.width;
    const dy = (event.clientY - lastSinglePos.y) / rect.height;
    lastSinglePos = { x: event.clientX, y: event.clientY };

    emit(
      'update:framing',
      clampFraming({
        ...framing,
        panX: framing.panX + dx,
        panY: framing.panY + dy,
      }),
    );
  } else if (activePointers.size === 2) {
    const nextDist = getPinchDistance();
    if (lastPinchDist > 4 && nextDist > 4) {
      const ratio = nextDist / lastPinchDist;
      lastPinchDist = nextDist;
      emit(
        'update:framing',
        clampFraming({
          ...framing,
          zoom: framing.zoom * ratio,
        }),
      );
    }
  }
}

function onPointerUp(event: PointerEvent): void {
  activePointers.delete(event.pointerId);
  if (activePointers.size === 1) {
    const remaining = [...activePointers.values()][0];
    lastSinglePos = remaining ? { x: remaining.x, y: remaining.y } : null;
    lastPinchDist = 0;
  } else {
    lastSinglePos = null;
    lastPinchDist = 0;
  }
}

function onWheel(event: WheelEvent): void {
  if (mode !== 'single') return;
  event.preventDefault();
  const delta = event.deltaY < 0 ? 0.08 : -0.08;
  emit(
    'update:framing',
    clampFraming({
      ...framing,
      zoom: Number((framing.zoom + delta).toFixed(2)),
    }),
  );
}

watch(
  () => mode,
  () => {
    activePointers.clear();
    lastSinglePos = null;
    lastPinchDist = 0;
  },
);

watch(
  () => [
    source,
    dims.widthPx,
    dims.heightPx,
    biometrics.headMinRatio,
    biometrics.headMaxRatio,
    biometrics.eyeFromBottomMinRatio,
    framing.panX,
    framing.panY,
    framing.zoom,
    framing.quarterTurns,
    framing.tiltDegrees,
    lighting.brightness,
    lighting.contrast,
    lighting.warmth,
    lighting.edgeLift,
    mode,
    sheetLayout.sheet.id,
    sheetLayout.count,
    sheetLayout.gapPx,
    showOverlay,
    showCropMarks,
    comparingOriginal,
  ],
  () => {
    redraw();
  },
  { flush: 'post', immediate: true },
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
          mode === 'single'
            ? `Passport photo framing canvas (${dims.widthPx} by ${dims.heightPx} pixels at 300 DPI). Drag to reposition or scroll to zoom.`
            : `Print sheet preview showing ${sheetLayout.count} photos tiled on ${sheetLayout.sheet.label} at 300 DPI.`
        "
        class="max-h-[60dvh] max-w-full rounded border border-border-strong bg-paper shadow-sm touch-none"
        :class="mode === 'single' ? 'cursor-grab active:cursor-grabbing' : ''"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @wheel="onWheel"
      />
    </div>

    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
      <p v-if="mode === 'single'" class="text-ink-secondary">
        {{ biometrics.note }}
        <span class="mx-1.5 text-border-strong" aria-hidden="true">·</span>
        <span
          class="font-mono tabular-nums"
          :class="isLowResolution ? 'text-warning' : 'text-ink-muted'"
        >
          {{ effectiveDpi }} DPI source
        </span>
      </p>
      <p v-else class="font-mono tabular-nums text-ink-secondary">
        {{ sheetLayout.count }}× photos on {{ sheetLayout.sheet.label }} ({{
          sheetLayout.sheet.widthPx
        }}×{{ sheetLayout.sheet.heightPx }} px · 300 DPI)
      </p>

      <div class="flex flex-wrap items-center gap-2">
        <span v-if="scaledForMobile" class="font-mono text-[11px] text-ink-muted">
          Scaled for mobile memory
        </span>
        <button
          v-if="mode === 'single' && hasLightingAdjustments(lighting)"
          type="button"
          class="inline-flex min-h-11 items-center rounded border border-border bg-surface px-2.5 text-[11px] font-medium text-ink-secondary hover:border-border-strong hover:text-ink cursor-pointer md:min-h-7"
          @pointerdown="emit('update:comparingOriginal', true)"
          @pointerup="emit('update:comparingOriginal', false)"
          @pointerleave="emit('update:comparingOriginal', false)"
          @pointercancel="emit('update:comparingOriginal', false)"
        >
          {{ comparingOriginal ? 'Showing original' : 'Hold to compare (Space)' }}
        </button>
      </div>
    </div>

    <p
      v-if="isLowResolution"
      role="status"
      class="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs tabular-nums text-warning"
    >
      Photo may print softly ({{ effectiveDpi }} DPI) — move closer or use a higher-res image.
    </p>
  </div>
</template>
