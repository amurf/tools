import { clampNumber, type QuarterTurnDegrees } from '@tools/core';
import {
  PASSPORT_DPI,
  type BiometricGuides,
  type ResolvedPhotoDimensions,
  type SheetTilingLayout,
} from './passport-presets.ts';

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 4;
export const MAX_TILT_DEGREES = 10;
export const MAX_PAN_OFFSET = 1.5;
export const LOW_RES_DPI_THRESHOLD = 295;

export interface PassportFramingState {
  readonly panX: number;
  readonly panY: number;
  readonly zoom: number;
  readonly quarterTurns: QuarterTurnDegrees;
  readonly tiltDegrees: number;
}

export interface PassportLightingState {
  readonly brightness: number;
  readonly contrast: number;
  readonly warmth: number;
  readonly edgeLift: number;
}

export interface EffectiveCropDpiResult {
  readonly effectiveDpi: number;
  readonly isLowResolution: boolean;
}

export interface RenderPhotoOptions {
  readonly showOriginal?: boolean;
}

export interface RenderSheetOptions {
  readonly showCropMarks?: boolean;
}

export const INITIAL_FRAMING_STATE: PassportFramingState = {
  panX: 0,
  panY: 0,
  zoom: 1,
  quarterTurns: 0,
  tiltDegrees: 0,
};

export const INITIAL_LIGHTING_STATE: PassportLightingState = {
  brightness: 0,
  contrast: 0,
  warmth: 0,
  edgeLift: 0,
};

const clampFinite = (v: number, min: number, max: number): number =>
  Number.isFinite(v) ? clampNumber(v, min, max) : min;

const clampByte = (v: number): number => Math.round(clampNumber(v, 0, 255));

function getCoverScale(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  turns: QuarterTurnDegrees,
): number {
  const w = Math.max(1, srcW);
  const h = Math.max(1, srcH);
  const rot90 = turns === 90 || turns === 270;
  return Math.max(dstW / (rot90 ? h : w), dstH / (rot90 ? w : h));
}

function prepareWhiteCanvas(
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
): CanvasRenderingContext2D | null {
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

export const clampFraming = (f: PassportFramingState): PassportFramingState => ({
  panX: clampFinite(f.panX, -MAX_PAN_OFFSET, MAX_PAN_OFFSET),
  panY: clampFinite(f.panY, -MAX_PAN_OFFSET, MAX_PAN_OFFSET),
  zoom: clampFinite(f.zoom, MIN_ZOOM, MAX_ZOOM),
  quarterTurns: f.quarterTurns,
  tiltDegrees: clampFinite(f.tiltDegrees, -MAX_TILT_DEGREES, MAX_TILT_DEGREES),
});

export const hasLightingAdjustments = (l: PassportLightingState): boolean =>
  l.brightness !== 0 || l.contrast !== 0 || l.warmth !== 0 || l.edgeLift !== 0;

export function computeEffectiveCropDpi(
  sourceWidth: number,
  sourceHeight: number,
  targetDims: ResolvedPhotoDimensions,
  framing: PassportFramingState,
): EffectiveCropDpiResult {
  const cover = getCoverScale(
    sourceWidth,
    sourceHeight,
    targetDims.widthPx,
    targetDims.heightPx,
    framing.quarterTurns,
  );
  const effectiveDpi = Math.max(
    1,
    Math.round(PASSPORT_DPI / (cover * clampFinite(framing.zoom, MIN_ZOOM, MAX_ZOOM))),
  );
  return { effectiveDpi, isLowResolution: effectiveDpi < LOW_RES_DPI_THRESHOLD };
}

export function applyLightingAndEdgeLiftToRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  lighting: PassportLightingState,
): void {
  if (!hasLightingAdjustments(lighting) || width <= 0 || height <= 0) return;

  const bOff = lighting.brightness * 1.4;
  const cFac = 1 + lighting.contrast * 0.012;
  const wShift = lighting.warmth * 0.7;
  const edgeStrength = clampFinite(lighting.edgeLift, 0, 30) / 30;
  const [halfW, invRx, invRy, centerY] = [
    width / 2,
    1 / Math.max(1, width * 0.44),
    1 / Math.max(1, height * 0.46),
    height * 0.47,
  ];

  for (let y = 0; y < height; y += 1) {
    const dy = edgeStrength > 0 ? (y - centerY) * invRy : 0;
    const dy2 = dy * dy;
    const row = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x * 4;
      let r = ((rgba[idx] ?? 0) - 128) * cFac + 128 + bOff + wShift;
      let g = ((rgba[idx + 1] ?? 0) - 128) * cFac + 128 + bOff;
      let b = ((rgba[idx + 2] ?? 0) - 128) * cFac + 128 + bOff - wShift;

      if (edgeStrength > 0) {
        const dx = (x - halfW) * invRx;
        const dist = Math.sqrt(dx * dx + dy2);
        if (dist > 0.82) {
          const t = Math.min(1, (dist - 0.82) / 0.75);
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const wallWeight = luma > 130 ? Math.min(1, (luma - 130) / 80) : 0;
          const lift = t * t * (3 - 2 * t) * edgeStrength * wallWeight * 0.45;
          r += (250 - r) * lift;
          g += (250 - g) * lift;
          b += (250 - b) * lift;
        }
      }
      rgba[idx] = clampByte(r);
      rgba[idx + 1] = clampByte(g);
      rgba[idx + 2] = clampByte(b);
    }
  }
}

export function renderPassportPhotoToCanvas(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource & { readonly width: number; readonly height: number },
  targetWidth: number,
  targetHeight: number,
  framing: PassportFramingState,
  lighting: PassportLightingState,
  options: RenderPhotoOptions = {},
): void {
  const safeW = Math.max(1, Math.round(targetWidth));
  const safeH = Math.max(1, Math.round(targetHeight));
  const ctx = prepareWhiteCanvas(canvas, safeW, safeH);
  if (!ctx) return;

  const clamped = clampFraming(framing);
  const srcW = Math.max(1, source.width);
  const srcH = Math.max(1, source.height);
  const scale = getCoverScale(srcW, srcH, safeW, safeH, clamped.quarterTurns) * clamped.zoom;

  ctx.translate(safeW / 2 + clamped.panX * safeW, safeH / 2 + clamped.panY * safeH);
  ctx.rotate(((clamped.quarterTurns + clamped.tiltDegrees) * Math.PI) / 180);
  ctx.scale(scale, scale);
  ctx.drawImage(source, -srcW / 2, -srcH / 2, srcW, srcH);
  ctx.restore();

  if (!options.showOriginal && hasLightingAdjustments(lighting)) {
    const imageData = ctx.getImageData(0, 0, safeW, safeH);
    applyLightingAndEdgeLiftToRgba(imageData.data, safeW, safeH, lighting);
    ctx.putImageData(imageData, 0, 0);
  }
}

function strokeStyled(
  ctx: CanvasRenderingContext2D,
  color: string,
  lineWidth: number,
  dash: number[],
  draw: () => void,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.setLineDash(dash);
  ctx.beginPath();
  draw();
  ctx.stroke();
}

export function drawBiometricOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  biometrics: BiometricGuides,
): void {
  const u = Math.max(1, Math.min(width, height) / 360);
  const eyeTopY = height * (1 - biometrics.eyeFromBottomMaxRatio);
  const eyeBottomY = height * (1 - biometrics.eyeFromBottomMinRatio);
  const crownY = height * biometrics.topMarginRatio;
  const maxChinY = Math.min(height * 0.94, crownY + height * biometrics.headMaxRatio);
  const minChinY = Math.min(maxChinY, crownY + height * biometrics.headMinRatio);
  const headCenterY = crownY + (height * (biometrics.headMinRatio + biometrics.headMaxRatio)) / 4;
  const maxRx = Math.min(width * 0.34, ((maxChinY - crownY) * 0.68) / 2);
  const maxRy = (maxChinY - crownY) / 2;

  ctx.save();
  ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
  ctx.fillRect(0, eyeTopY, width, Math.max(2, eyeBottomY - eyeTopY));

  strokeStyled(ctx, 'rgba(16, 185, 129, 0.72)', u, [4 * u, 4 * u], () => {
    ctx.moveTo(0, eyeTopY);
    ctx.lineTo(width, eyeTopY);
    ctx.moveTo(0, eyeBottomY);
    ctx.lineTo(width, eyeBottomY);
  });
  strokeStyled(ctx, 'rgba(24, 24, 27, 0.45)', u, [5 * u, 5 * u], () => {
    ctx.moveTo(width / 2, 0);
    ctx.lineTo(width / 2, height);
  });
  strokeStyled(ctx, 'rgba(24, 24, 27, 0.65)', 1.2 * u, [], () => {
    for (const [inset, y] of [
      [0.25, crownY],
      [0.32, minChinY],
      [0.28, maxChinY],
    ] as const) {
      ctx.moveTo(width * inset, y);
      ctx.lineTo(width * (1 - inset), y);
    }
  });

  const drawMaxOval = () => ctx.ellipse(width / 2, crownY + maxRy, maxRx, maxRy, 0, 0, Math.PI * 2);
  strokeStyled(ctx, 'rgba(255, 255, 255, 0.75)', 2.6 * u, [], drawMaxOval);
  strokeStyled(ctx, 'rgba(24, 24, 27, 0.78)', 1.25 * u, [], drawMaxOval);
  strokeStyled(ctx, 'rgba(24, 24, 27, 0.5)', u, [4 * u, 4 * u], () =>
    ctx.ellipse(
      width / 2,
      headCenterY,
      maxRx * (biometrics.headMinRatio / biometrics.headMaxRatio),
      (minChinY - crownY) / 2,
      0,
      0,
      Math.PI * 2,
    ),
  );

  ctx.setLineDash([]);
  const fontSize = Math.max(10, Math.round(11 * u));
  ctx.font = `500 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textBaseline = 'middle';
  for (const [text, y, right] of [
    ['Crown', crownY, false],
    ['Eyes', (eyeTopY + eyeBottomY) / 2, true],
    ['Chin', maxChinY, false],
  ] as const) {
    const padX = 5 * u;
    const boxW = ctx.measureText(text).width + padX * 2;
    const boxH = fontSize + 6 * u;
    const x = right ? width - boxW - 6 * u : 6 * u;
    const cy = clampNumber(y, boxH / 2 + 2, height - boxH / 2 - 2);
    ctx.fillStyle = 'rgba(24, 24, 27, 0.72)';
    ctx.fillRect(x, cy - boxH / 2, boxW, boxH);
    ctx.fillStyle = '#fafafa';
    ctx.fillText(text, x + padX, cy);
  }
  ctx.restore();
}

export function renderPrintSheetToCanvas(
  canvas: HTMLCanvasElement,
  photoCanvas: HTMLCanvasElement,
  layout: SheetTilingLayout,
  options: RenderSheetOptions = {},
): void {
  const { widthPx, heightPx } = layout.sheet;
  const ctx = prepareWhiteCanvas(canvas, widthPx, heightPx);
  if (!ctx) return;

  for (const t of layout.tiles) {
    if (layout.rotatedTiles) {
      ctx.save();
      ctx.translate(t.x + t.width / 2, t.y + t.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(photoCanvas, -t.height / 2, -t.width / 2, t.height, t.width);
      ctx.restore();
    } else {
      ctx.drawImage(photoCanvas, t.x, t.y, t.width, t.height);
    }
  }

  if (options.showCropMarks !== false && layout.tiles.length > 0) {
    const mark = Math.max(14, Math.round(Math.min(widthPx, heightPx) * 0.015));
    ctx.strokeStyle = '#9ca3af';
    ctx.lineWidth = Math.max(1, Math.round(widthPx / 1200));
    for (const t of layout.tiles) ctx.strokeRect(t.x + 0.5, t.y + 0.5, t.width - 1, t.height - 1);

    strokeStyled(ctx, '#3f3f46', Math.max(1.5, Math.round(widthPx / 900)), [], () => {
      for (const t of layout.tiles) {
        for (const [cx, dx] of [
          [t.x, mark],
          [t.x + t.width, -mark],
        ] as const) {
          for (const [cy, dy] of [
            [t.y, mark],
            [t.y + t.height, -mark],
          ] as const) {
            ctx.moveTo(cx, cy + dy);
            ctx.lineTo(cx, cy);
            ctx.lineTo(cx + dx, cy);
          }
        }
      }
    });
  }
  ctx.restore();
}
