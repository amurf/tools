<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { clampNumber, loadHtmlImage, releaseCanvas } from '@tools/core';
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
let loadSeq = 0;

const CORNER_LABELS = ['TL', 'TR', 'BR', 'BL'] as const;
const HANDLE_HIT_RADIUS_PX = 28;
const PADDING_PX = 20;

const toCanvas = (pt: Point2D): Point2D => ({
  x: drawRect.x + pt.x * drawRect.w,
  y: drawRect.y + pt.y * drawRect.h,
});

function strokeDouble(
  ctx: CanvasRenderingContext2D,
  outer: string,
  ow: number,
  iw: number,
  draw: () => void,
): void {
  ctx.beginPath();
  draw();
  ctx.strokeStyle = outer;
  ctx.lineWidth = ow;
  ctx.stroke();
  ctx.strokeStyle = '#fafafa';
  ctx.lineWidth = iw;
  ctx.stroke();
}

function traceQuad(ctx: CanvasRenderingContext2D, pts: readonly Point2D[]): void {
  const [p0, p1, p2, p3] = pts;
  if (!p0 || !p1 || !p2 || !p3) return;
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.closePath();
}

function drawZoomLoupe(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  norm: Point2D,
  cPt: Point2D,
  canvasW: number,
): void {
  const [r, margin] = [54, 16];
  const cx = cPt.x < canvasW * 0.5 ? canvasW - r - margin : r + margin;
  const cy = r + margin;
  const span = Math.max(48, Math.min(img.naturalWidth, img.naturalHeight) * 0.16);

  const canvasBg =
    typeof document !== 'undefined'
      ? getComputedStyle(document.documentElement).getPropertyValue('--ui-canvas').trim()
      : '';

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = canvasBg || '#101012';
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.drawImage(
    img,
    norm.x * img.naturalWidth - span * 0.5,
    norm.y * img.naturalHeight - span * 0.5,
    span,
    span,
    cx - r,
    cy - r,
    r * 2,
    r * 2,
  );
  strokeDouble(ctx, 'rgba(16, 16, 18, 0.85)', 3, 1.5, () => {
    ctx.moveTo(cx - 14, cy);
    ctx.lineTo(cx + 14, cy);
    ctx.moveTo(cx, cy - 14);
    ctx.lineTo(cx, cy + 14);
  });
  ctx.restore();

  ctx.save();
  strokeDouble(ctx, '#18181b', 3, 1.5, () => ctx.arc(cx, cy, r, 0, Math.PI * 2));
  ctx.restore();
}

function drawQuadOverlay(): void {
  const canvas = canvasRef.value;
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;
  if (!loadedImg || loadedImg.naturalWidth === 0 || loadedImg.naturalHeight === 0) {
    releaseCanvas(canvas);
    return;
  }

  const scale = Math.min(
    1,
    (860 - PADDING_PX * 2) / loadedImg.naturalWidth,
    (620 - PADDING_PX * 2) / loadedImg.naturalHeight,
  );
  const [imgW, imgH] = [
    Math.max(120, Math.round(loadedImg.naturalWidth * scale)),
    Math.max(120, Math.round(loadedImg.naturalHeight * scale)),
  ];
  const [canvasW, canvasH] = [imgW + PADDING_PX * 2, imgH + PADDING_PX * 2];
  if (canvas.width !== canvasW || canvas.height !== canvasH) {
    canvas.width = canvasW;
    canvas.height = canvasH;
  }

  drawRect = { x: PADDING_PX, y: PADDING_PX, w: imgW, h: imgH };
  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.drawImage(loadedImg, drawRect.x, drawRect.y, drawRect.w, drawRect.h);

  const pts = localQuad.map(toCanvas);
  ctx.save();
  ctx.fillStyle = 'rgba(14, 15, 17, 0.48)';
  ctx.beginPath();
  ctx.rect(drawRect.x, drawRect.y, drawRect.w, drawRect.h);
  traceQuad(ctx, pts);
  ctx.fill('evenodd');
  strokeDouble(ctx, 'rgba(14, 15, 17, 0.85)', 3.5, 1.75, () => traceQuad(ctx, pts));
  ctx.restore();

  ctx.save();
  ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 4; i += 1) {
    const pt = pts[i];
    if (!pt) continue;
    const active = activeCorner.value === i;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, active ? 15 : 12, 0, Math.PI * 2);
    ctx.fillStyle = active ? '#18181b' : '#fafafa';
    ctx.fill();
    ctx.strokeStyle = active ? '#fafafa' : '#18181b';
    ctx.stroke();
    ctx.fillStyle = active ? '#fafafa' : '#18181b';
    ctx.fillText(CORNER_LABELS[i] ?? '', pt.x, pt.y + 0.5);
  }
  ctx.restore();

  if (activeCorner.value !== null) {
    const norm = localQuad[activeCorner.value];
    const cPt = pts[activeCorner.value];
    if (norm && cPt) drawZoomLoupe(ctx, loadedImg, norm, cPt, canvasW);
  }
}

function getPointerPos(e: PointerEvent): Point2D | null {
  const c = canvasRef.value;
  const r = c?.getBoundingClientRect();
  if (!c || !r || r.width <= 0 || r.height <= 0) return null;
  return {
    x: ((e.clientX - r.left) / r.width) * c.width,
    y: ((e.clientY - r.top) / r.height) * c.height,
  };
}

function tryCapture(pointerId: number, release: boolean): void {
  const c = canvasRef.value;
  const fn = release ? c?.releasePointerCapture : c?.setPointerCapture;
  if (!c || typeof fn !== 'function') return;
  try {
    fn.call(c, pointerId);
  } catch {
    // Ignore synthetic pointer events in tests
  }
}

function onPointerDown(e: PointerEvent): void {
  const c = canvasRef.value;
  const pos = disabled || !c ? null : getPointerPos(e);
  if (!c || !pos) return;
  const r = c.getBoundingClientRect();
  let bestIdx: number | null = null;
  let bestDist = Math.max(
    HANDLE_HIT_RADIUS_PX,
    HANDLE_HIT_RADIUS_PX * (r.width > 0 ? c.width / r.width : 1),
  );
  for (let i = 0; i < 4; i += 1) {
    const corner = localQuad[i];
    if (!corner) continue;
    const cPt = toCanvas(corner);
    const d = Math.hypot(pos.x - cPt.x, pos.y - cPt.y);
    if (d <= bestDist) [bestDist, bestIdx] = [d, i];
  }
  if (bestIdx === null) return;
  e.preventDefault();
  activeCorner.value = bestIdx;
  invalidHint.value = '';
  tryCapture(e.pointerId, false);
  drawQuadOverlay();
}

function onPointerMove(e: PointerEvent): void {
  if (activeCorner.value === null || disabled) return;
  const pos = getPointerPos(e);
  if (!pos) return;
  const pt: Point2D = {
    x: clampNumber((pos.x - drawRect.x) / Math.max(1, drawRect.w), 0.005, 0.995),
    y: clampNumber((pos.y - drawRect.y) / Math.max(1, drawRect.h), 0.005, 0.995),
  };
  const idx = activeCorner.value;
  const cand: QuadCorners = [
    idx === 0 ? pt : localQuad[0],
    idx === 1 ? pt : localQuad[1],
    idx === 2 ? pt : localQuad[2],
    idx === 3 ? pt : localQuad[3],
  ];
  if (!validateQuad(cand).valid) {
    invalidHint.value = 'Keep corners forming a convex document shape.';
    return;
  }
  invalidHint.value = '';
  localQuad = cand;
  emit('update:quad', cand);
  drawQuadOverlay();
}

function finishDrag(restore: boolean, e?: PointerEvent): void {
  if (activeCorner.value === null) return;
  if (e) tryCapture(e.pointerId, true);
  activeCorner.value = null;
  invalidHint.value = '';
  if (restore) localQuad = quad;
  drawQuadOverlay();
  if (!restore) emit('commit', localQuad);
}

async function refreshImage(): Promise<void> {
  const seq = ++loadSeq;
  loadedImg = imageUrl && typeof Image !== 'undefined' ? await loadHtmlImage(imageUrl) : null;
  if (seq === loadSeq) drawQuadOverlay();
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
  () => void refreshImage(),
);
onMounted(() => void refreshImage());
onBeforeUnmount(() => {
  if (canvasRef.value) releaseCanvas(canvasRef.value);
  loadedImg = null;
});

defineExpose({ cancelActiveDrag: () => finishDrag(true) });
</script>

<template>
  <div class="flex flex-1 flex-col rounded-lg border border-border bg-surface">
    <div class="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
      <span class="text-xs font-medium tabular-nums text-ink">
        Page {{ pageNumber }} · Drag corners to match paper edges
      </span>
      <span v-if="invalidHint" role="status" class="text-xs text-warning">
        {{ invalidHint }}
      </span>
      <span v-else class="hidden font-mono text-xs text-ink-muted sm:inline">
        Zoom loupe appears while dragging
      </span>
    </div>

    <div
      class="ui-checker-backdrop flex min-h-72 flex-1 items-center justify-center overflow-hidden p-3"
    >
      <canvas
        ref="canvasRef"
        role="img"
        :aria-label="`Perspective corner editor for page ${pageNumber}`"
        class="max-h-[58dvh] max-w-full touch-none select-none rounded border border-border/60"
        :class="activeCorner !== null ? 'cursor-grabbing' : 'cursor-grab'"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="finishDrag(false, $event)"
        @pointercancel="finishDrag(false, $event)"
      />
    </div>
  </div>
</template>
