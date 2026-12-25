<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { loadHtmlImage } from '@suite/core';
import { validateQuad, type Point2D, type QuadCorners } from './homography.ts';

const {
  imageUrl,
  quad,
  pageNumber,
  disabled = false,
} = defineProps<{
  imageUrl: string;
  quad: QuadCorners;
  pageNumber: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:quad': [next: QuadCorners];
  commit: [next: QuadCorners];
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const activeCorner = ref<number | null>(null);
const invalidHint = ref('');

let loadedImg: HTMLImageElement | null = null;
let drawRect = { x: 0, y: 0, w: 1, h: 1 };
let localQuad: QuadCorners = quad;

const CORNER_LABELS = ['TL', 'TR', 'BR', 'BL'] as const;
const HANDLE_HIT_RADIUS_PX = 28; // 56x56px >= 44x44px touch target
const PADDING_PX = 20;

function quadPointToCanvas(pt: Point2D): Point2D {
  return {
    x: drawRect.x + pt.x * drawRect.w,
    y: drawRect.y + pt.y * drawRect.h,
  };
}

function canvasPointToNorm(cx: number, cy: number): Point2D {
  const x = (cx - drawRect.x) / Math.max(1, drawRect.w);
  const y = (cy - drawRect.y) / Math.max(1, drawRect.h);
  return {
    x: Math.max(0.005, Math.min(0.995, x)),
    y: Math.max(0.005, Math.min(0.995, y)),
  };
}

function drawQuadOverlay(): void {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (!loadedImg || loadedImg.naturalWidth === 0 || loadedImg.naturalHeight === 0) {
    canvas.width = 0;
    canvas.height = 0;
    return;
  }

  const maxDisplayW = 860;
  const maxDisplayH = 620;
  const scale = Math.min(
    1,
    (maxDisplayW - PADDING_PX * 2) / loadedImg.naturalWidth,
    (maxDisplayH - PADDING_PX * 2) / loadedImg.naturalHeight,
  );
  const imgW = Math.max(120, Math.round(loadedImg.naturalWidth * scale));
  const imgH = Math.max(120, Math.round(loadedImg.naturalHeight * scale));
  const canvasW = imgW + PADDING_PX * 2;
  const canvasH = imgH + PADDING_PX * 2;

  if (canvas.width !== canvasW || canvas.height !== canvasH) {
    canvas.width = canvasW;
    canvas.height = canvasH;
  }

  drawRect = { x: PADDING_PX, y: PADDING_PX, w: imgW, h: imgH };
  ctx.clearRect(0, 0, canvasW, canvasH);

  // Draw base photo
  ctx.drawImage(loadedImg, drawRect.x, drawRect.y, drawRect.w, drawRect.h);

  const pts = localQuad.map(quadPointToCanvas);
  const [p0, p1, p2, p3] = pts;
  if (!p0 || !p1 || !p2 || !p3) return;

  // Dim outside of the selected quadrilateral using even-odd fill rule
  ctx.save();
  ctx.fillStyle = 'rgba(14, 15, 17, 0.48)';
  ctx.beginPath();
  ctx.rect(drawRect.x, drawRect.y, drawRect.w, drawRect.h);
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.closePath();
  ctx.fill('evenodd');
  ctx.restore();

  // Crisp high-contrast quad edges (double stroke for visibility on both light & dark photos)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.closePath();
  ctx.strokeStyle = 'rgba(14, 15, 17, 0.85)';
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.strokeStyle = '#fafafa';
  ctx.lineWidth = 1.75;
  ctx.stroke();
  ctx.restore();

  // Touch-friendly corner handles
  for (let i = 0; i < 4; i += 1) {
    const pt = pts[i];
    if (!pt) continue;
    const isActive = activeCorner.value === i;
    const radius = isActive ? 15 : 12;

    ctx.save();
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = isActive ? '#18181b' : '#fafafa';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = isActive ? '#fafafa' : '#18181b';
    ctx.stroke();

    ctx.fillStyle = isActive ? '#fafafa' : '#18181b';
    ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(CORNER_LABELS[i] ?? '', pt.x, pt.y + 0.5);
    ctx.restore();
  }

  // On-canvas zoom loupe while dragging a corner so thumbs never obscure the target point
  if (activeCorner.value !== null) {
    const normCorner = localQuad[activeCorner.value];
    const canvasCorner = pts[activeCorner.value];
    if (normCorner && canvasCorner) {
      drawZoomLoupe(ctx, loadedImg, normCorner, canvasCorner, canvasW);
    }
  }
}

function drawZoomLoupe(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  normCorner: Point2D,
  canvasCorner: Point2D,
  canvasW: number,
): void {
  const loupeRadius = 54;
  const margin = 16;
  // Place loupe on the opposite horizontal side of the canvas from the dragged corner
  const placeRight = canvasCorner.x < canvasW * 0.5;
  const cx = placeRight ? canvasW - loupeRadius - margin : loupeRadius + margin;
  const cy = loupeRadius + margin;

  const srcX = normCorner.x * img.naturalWidth;
  const srcY = normCorner.y * img.naturalHeight;
  const sampleSpan = Math.max(48, Math.min(img.naturalWidth, img.naturalHeight) * 0.16);
  const halfSpan = sampleSpan * 0.5;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, loupeRadius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  ctx.fillStyle = '#0e0f11';
  ctx.fillRect(cx - loupeRadius, cy - loupeRadius, loupeRadius * 2, loupeRadius * 2);
  ctx.drawImage(
    img,
    srcX - halfSpan,
    srcY - halfSpan,
    sampleSpan,
    sampleSpan,
    cx - loupeRadius,
    cy - loupeRadius,
    loupeRadius * 2,
    loupeRadius * 2,
  );

  // Precision crosshair at loupe center
  ctx.strokeStyle = 'rgba(14, 15, 17, 0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - 14, cy);
  ctx.lineTo(cx + 14, cy);
  ctx.moveTo(cx, cy - 14);
  ctx.lineTo(cx, cy + 14);
  ctx.stroke();

  ctx.strokeStyle = '#fafafa';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - 14, cy);
  ctx.lineTo(cx + 14, cy);
  ctx.moveTo(cx, cy - 14);
  ctx.lineTo(cx, cy + 14);
  ctx.stroke();
  ctx.restore();

  // Outer loupe bezel
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, loupeRadius, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#18181b';
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#fafafa';
  ctx.stroke();
  ctx.restore();
}

function getPointerCanvasPos(event: PointerEvent): Point2D | null {
  const canvas = canvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: ((event.clientX - rect.left) / rect.width) * canvas.width,
    y: ((event.clientY - rect.top) / rect.height) * canvas.height,
  };
}

function findNearestCorner(canvasPt: Point2D): number | null {
  const canvas = canvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  const cssScale = rect.width > 0 ? canvas.width / rect.width : 1;
  const hitRadius = Math.max(HANDLE_HIT_RADIUS_PX, HANDLE_HIT_RADIUS_PX * cssScale);

  let bestIndex: number | null = null;
  let bestDist = hitRadius;
  for (let i = 0; i < 4; i += 1) {
    const corner = localQuad[i];
    if (!corner) continue;
    const cPt = quadPointToCanvas(corner);
    const d = Math.hypot(canvasPt.x - cPt.x, canvasPt.y - cPt.y);
    if (d <= bestDist) {
      bestDist = d;
      bestIndex = i;
    }
  }
  return bestIndex;
}

function onPointerDown(event: PointerEvent): void {
  if (disabled) return;
  const pos = getPointerCanvasPos(event);
  if (!pos) return;
  const idx = findNearestCorner(pos);
  if (idx === null) return;

  event.preventDefault();
  activeCorner.value = idx;
  invalidHint.value = '';
  const canvas = canvasRef.value;
  if (canvas && typeof canvas.setPointerCapture === 'function') {
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may not have an active pointerId
    }
  }
  drawQuadOverlay();
}

function onPointerMove(event: PointerEvent): void {
  if (activeCorner.value === null || disabled) return;
  const pos = getPointerCanvasPos(event);
  if (!pos) return;

  const normPt = canvasPointToNorm(pos.x, pos.y);
  const idx = activeCorner.value;
  const candidate: QuadCorners = [
    idx === 0 ? normPt : localQuad[0],
    idx === 1 ? normPt : localQuad[1],
    idx === 2 ? normPt : localQuad[2],
    idx === 3 ? normPt : localQuad[3],
  ];

  const check = validateQuad(candidate);
  if (!check.valid) {
    invalidHint.value = 'Keep corners forming a convex document shape.';
    return;
  }

  invalidHint.value = '';
  localQuad = candidate;
  emit('update:quad', candidate);
  drawQuadOverlay();
}

function endDrag(event?: PointerEvent): void {
  if (activeCorner.value === null) return;
  const canvas = canvasRef.value;
  if (canvas && event && typeof canvas.releasePointerCapture === 'function') {
    try {
      canvas.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if capture was not active
    }
  }
  activeCorner.value = null;
  invalidHint.value = '';
  drawQuadOverlay();
  emit('commit', localQuad);
}

function cancelActiveDrag(): void {
  if (activeCorner.value === null) return;
  activeCorner.value = null;
  invalidHint.value = '';
  localQuad = quad;
  drawQuadOverlay();
}

let loadSeq = 0;

async function refreshImage(): Promise<void> {
  const seq = ++loadSeq;
  if (!imageUrl || typeof Image === 'undefined') {
    loadedImg = null;
    drawQuadOverlay();
    return;
  }
  const img = await loadHtmlImage(imageUrl);
  if (seq !== loadSeq) return;
  loadedImg = img;
  drawQuadOverlay();
}

watch(
  () => quad,
  (next) => {
    localQuad = next;
    drawQuadOverlay();
  },
);

watch(
  () => imageUrl,
  () => {
    void refreshImage();
  },
);

onMounted(() => {
  void refreshImage();
});

onBeforeUnmount(() => {
  const canvas = canvasRef.value;
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
  loadedImg = null;
});

defineExpose({ cancelActiveDrag });
</script>

<template>
  <div class="flex flex-1 flex-col rounded-lg border border-border bg-surface">
    <div class="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
      <span class="text-xs font-medium tabular-nums text-ink">
        Page {{ pageNumber }} · Drag corners to match paper edges
      </span>
      <span v-if="invalidHint" role="status" class="text-[11px] text-warning">
        {{ invalidHint }}
      </span>
      <span v-else class="hidden font-mono text-[11px] text-ink-muted sm:inline">
        Zoom loupe appears while dragging
      </span>
    </div>

    <div
      class="suite-checker-backdrop flex min-h-72 flex-1 items-center justify-center overflow-hidden p-3"
    >
      <canvas
        ref="canvasRef"
        role="img"
        :aria-label="`Perspective corner editor for page ${pageNumber}`"
        class="max-h-[58dvh] max-w-full touch-none select-none rounded border border-border/60"
        :class="activeCorner !== null ? 'cursor-grabbing' : 'cursor-grab'"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="endDrag"
        @pointercancel="endDrag"
      />
    </div>
  </div>
</template>
