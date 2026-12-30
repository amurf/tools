import type { QuarterTurnDegrees } from '@tools/core';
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
  /** Normalized horizontal offset relative to target photo width (-1.5..1.5). */
  readonly panX: number;
  /** Normalized vertical offset relative to target photo height (-1.5..1.5). */
  readonly panY: number;
  /** Zoom multiplier relative to cover-fit scale (0.5..4.0). */
  readonly zoom: number;
  /** 90-degree clockwise quarter turns (0 | 90 | 180 | 270). */
  readonly quarterTurns: QuarterTurnDegrees;
  /** Fine straightening tilt in degrees (-10..10). */
  readonly tiltDegrees: number;
}

export interface PassportLightingState {
  /** Subtle exposure lift/darken (-25..25). */
  readonly brightness: number;
  /** Subtle tonal contrast (-25..25). */
  readonly contrast: number;
  /** White-balance warmth shift (-25..25; positive warms, negative cools). */
  readonly warmth: number;
  /** Gentle outer-edge vignette lift for plain light walls (0..30). */
  readonly edgeLift: number;
}

export interface EffectiveCropDpiResult {
  readonly effectiveDpi: number;
  readonly isLowResolution: boolean;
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

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clampFraming(framing: PassportFramingState): PassportFramingState {
  return {
    panX: clamp(framing.panX, -MAX_PAN_OFFSET, MAX_PAN_OFFSET),
    panY: clamp(framing.panY, -MAX_PAN_OFFSET, MAX_PAN_OFFSET),
    zoom: clamp(framing.zoom, MIN_ZOOM, MAX_ZOOM),
    quarterTurns: framing.quarterTurns,
    tiltDegrees: clamp(framing.tiltDegrees, -MAX_TILT_DEGREES, MAX_TILT_DEGREES),
  };
}

export function hasLightingAdjustments(lighting: PassportLightingState): boolean {
  return (
    lighting.brightness !== 0 ||
    lighting.contrast !== 0 ||
    lighting.warmth !== 0 ||
    lighting.edgeLift !== 0
  );
}

/**
 * Computes effective source DPI for the current framing and preset physical dimensions.
 * Warns whenever source pixels covering the cropped frame fall below 300 DPI.
 */
export function computeEffectiveCropDpi(
  sourceWidth: number,
  sourceHeight: number,
  targetDims: ResolvedPhotoDimensions,
  framing: PassportFramingState,
): EffectiveCropDpiResult {
  const safeSrcW = Math.max(1, sourceWidth);
  const safeSrcH = Math.max(1, sourceHeight);
  const rotated90 = framing.quarterTurns === 90 || framing.quarterTurns === 270;
  const orientedW = rotated90 ? safeSrcH : safeSrcW;
  const orientedH = rotated90 ? safeSrcW : safeSrcH;

  const coverScale = Math.max(targetDims.widthPx / orientedW, targetDims.heightPx / orientedH);
  const actualScale = coverScale * clamp(framing.zoom, MIN_ZOOM, MAX_ZOOM);
  const effectiveDpi = Math.max(1, Math.round(PASSPORT_DPI / actualScale));

  return {
    effectiveDpi,
    isLowResolution: effectiveDpi < LOW_RES_DPI_THRESHOLD,
  };
}

function clampByte(value: number): number {
  if (value <= 0) return 0;
  if (value >= 255) return 255;
  return Math.round(value);
}

/**
 * Applies subtle, honest tonal adjustments (brightness, contrast, white-balance warmth,
 * and gentle outer-edge vignette lift for plain light walls) directly on RGBA pixels.
 */
export function applyLightingAndEdgeLiftToRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  lighting: PassportLightingState,
): void {
  if (!hasLightingAdjustments(lighting) || width <= 0 || height <= 0) {
    return;
  }

  const brightnessOffset = lighting.brightness * 1.4;
  const contrastFactor = 1 + lighting.contrast * 0.012;
  const warmRed = lighting.warmth * 0.7;
  const warmBlue = -lighting.warmth * 0.7;
  const edgeStrength = clamp(lighting.edgeLift, 0, 30) / 30;

  const halfW = width / 2;
  // Elliptical inner zone protecting head/shoulders center from edge-vignette lift
  const invRx = 1 / Math.max(1, width * 0.44);
  const invRy = 1 / Math.max(1, height * 0.46);
  const centerY = height * 0.47;

  for (let y = 0; y < height; y++) {
    const dy = edgeStrength > 0 ? (y - centerY) * invRy : 0;
    const dy2 = dy * dy;
    const rowOffset = y * width * 4;

    for (let x = 0; x < width; x++) {
      const idx = rowOffset + x * 4;
      let r = rgba[idx] ?? 0;
      let g = rgba[idx + 1] ?? 0;
      let b = rgba[idx + 2] ?? 0;

      if (lighting.contrast !== 0) {
        r = (r - 128) * contrastFactor + 128;
        g = (g - 128) * contrastFactor + 128;
        b = (b - 128) * contrastFactor + 128;
      }

      if (lighting.brightness !== 0) {
        r += brightnessOffset;
        g += brightnessOffset;
        b += brightnessOffset;
      }

      if (lighting.warmth !== 0) {
        r += warmRed;
        b += warmBlue;
      }

      if (edgeStrength > 0) {
        const dx = (x - halfW) * invRx;
        const dist = Math.sqrt(dx * dx + dy2);
        // Smooth radial ramp starting strictly outside the face oval (dist > 0.82)
        if (dist > 0.82) {
          const t = Math.min(1, (dist - 0.82) / 0.75);
          const smooth = t * t * (3 - 2 * t);
          // Only lift already-light wall tones (> 130 luma) gently towards off-white (250)
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const wallWeight = luma > 130 ? Math.min(1, (luma - 130) / 80) : 0;
          const lift = smooth * edgeStrength * wallWeight * 0.45;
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

export interface RenderPhotoOptions {
  /** When true, skips lighting/edge-lift adjustments for hold-to-compare preview. */
  readonly showOriginal?: boolean;
}

/**
 * Renders the framed and adjusted passport portrait at exact target dimensions onto `canvas`.
 */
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
  if (canvas.width !== safeW || canvas.height !== safeH) {
    canvas.width = safeW;
    canvas.height = safeH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const clamped = clampFraming(framing);
  const srcW = Math.max(1, source.width);
  const srcH = Math.max(1, source.height);
  const rotated90 = clamped.quarterTurns === 90 || clamped.quarterTurns === 270;
  const orientedW = rotated90 ? srcH : srcW;
  const orientedH = rotated90 ? srcW : srcH;

  const coverScale = Math.max(safeW / orientedW, safeH / orientedH);
  const drawScale = coverScale * clamped.zoom;
  const totalRadians = ((clamped.quarterTurns + clamped.tiltDegrees) * Math.PI) / 180;

  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, safeW, safeH);

  ctx.translate(safeW / 2 + clamped.panX * safeW, safeH / 2 + clamped.panY * safeH);
  ctx.rotate(totalRadians);
  ctx.scale(drawScale, drawScale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, -srcW / 2, -srcH / 2, srcW, srcH);
  ctx.restore();

  if (!options.showOriginal && hasLightingAdjustments(lighting)) {
    const imageData = ctx.getImageData(0, 0, safeW, safeH);
    applyLightingAndEdgeLiftToRgba(imageData.data, safeW, safeH, lighting);
    ctx.putImageData(imageData, 0, 0);
  }
}

/**
 * Draws the CSP-safe translucent biometric compliance overlay directly on a Canvas 2D context:
 * centerline, crown-to-chin head-height target zone, and eye-line horizontal band.
 */
export function drawBiometricOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  biometrics: BiometricGuides,
): void {
  const lineUnit = Math.max(1, Math.min(width, height) / 360);

  ctx.save();

  // Eye-line compliance band (measured from bottom of photo per ICAO / US DOS specs)
  const eyeTopY = height * (1 - biometrics.eyeFromBottomMaxRatio);
  const eyeBottomY = height * (1 - biometrics.eyeFromBottomMinRatio);
  const eyeBandH = Math.max(2, eyeBottomY - eyeTopY);

  ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
  ctx.fillRect(0, eyeTopY, width, eyeBandH);

  ctx.strokeStyle = 'rgba(16, 185, 129, 0.72)';
  ctx.lineWidth = lineUnit;
  ctx.setLineDash([4 * lineUnit, 4 * lineUnit]);
  ctx.beginPath();
  ctx.moveTo(0, eyeTopY);
  ctx.lineTo(width, eyeTopY);
  ctx.moveTo(0, eyeBottomY);
  ctx.lineTo(width, eyeBottomY);
  ctx.stroke();

  // Head crown-to-chin target band (outer max oval + inner min oval)
  const avgHeadRatio = (biometrics.headMinRatio + biometrics.headMaxRatio) / 2;
  const crownY = height * biometrics.topMarginRatio;
  const maxChinY = Math.min(height * 0.94, crownY + height * biometrics.headMaxRatio);
  const minChinY = Math.min(maxChinY, crownY + height * biometrics.headMinRatio);
  const headCenterY = crownY + (height * avgHeadRatio) / 2;

  const maxRx = Math.min(width * 0.34, ((maxChinY - crownY) * 0.68) / 2);
  const maxRy = (maxChinY - crownY) / 2;
  const minRx = maxRx * (biometrics.headMinRatio / biometrics.headMaxRatio);
  const minRy = (minChinY - crownY) / 2;

  // Vertical centerline
  ctx.strokeStyle = 'rgba(24, 24, 27, 0.45)';
  ctx.lineWidth = lineUnit;
  ctx.setLineDash([5 * lineUnit, 5 * lineUnit]);
  ctx.beginPath();
  ctx.moveTo(width / 2, 0);
  ctx.lineTo(width / 2, height);
  ctx.stroke();

  // Crown & chin horizontal reference ticks
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(24, 24, 27, 0.65)';
  ctx.lineWidth = 1.2 * lineUnit;
  ctx.beginPath();
  // Crown line
  ctx.moveTo(width * 0.25, crownY);
  ctx.lineTo(width * 0.75, crownY);
  // Min & max chin ticks
  ctx.moveTo(width * 0.32, minChinY);
  ctx.lineTo(width * 0.68, minChinY);
  ctx.moveTo(width * 0.28, maxChinY);
  ctx.lineTo(width * 0.72, maxChinY);
  ctx.stroke();

  // Outer max head oval (solid high-contrast with white halo for visibility on dark/light hair)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.lineWidth = 2.6 * lineUnit;
  ctx.beginPath();
  ctx.ellipse(width / 2, crownY + maxRy, maxRx, maxRy, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(24, 24, 27, 0.78)';
  ctx.lineWidth = 1.25 * lineUnit;
  ctx.beginPath();
  ctx.ellipse(width / 2, crownY + maxRy, maxRx, maxRy, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Inner min head oval (dashed)
  ctx.strokeStyle = 'rgba(24, 24, 27, 0.5)';
  ctx.lineWidth = lineUnit;
  ctx.setLineDash([4 * lineUnit, 4 * lineUnit]);
  ctx.beginPath();
  ctx.ellipse(width / 2, headCenterY, minRx, minRy, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle labels on left edge
  ctx.setLineDash([]);
  const fontSize = Math.max(10, Math.round(11 * lineUnit));
  ctx.font = `500 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textBaseline = 'middle';

  const drawTag = (text: string, y: number, alignRight = false): void => {
    const metrics = ctx.measureText(text);
    const padX = 5 * lineUnit;
    const boxW = metrics.width + padX * 2;
    const boxH = fontSize + 6 * lineUnit;
    const x = alignRight ? width - boxW - 6 * lineUnit : 6 * lineUnit;
    const clampedY = Math.min(height - boxH / 2 - 2, Math.max(boxH / 2 + 2, y));

    ctx.fillStyle = 'rgba(24, 24, 27, 0.72)';
    ctx.fillRect(x, clampedY - boxH / 2, boxW, boxH);
    ctx.fillStyle = '#fafafa';
    ctx.fillText(text, x + padX, clampedY);
  };

  drawTag('Crown', crownY);
  drawTag('Eyes', (eyeTopY + eyeBottomY) / 2, true);
  drawTag('Chin', maxChinY);

  ctx.restore();
}

export interface RenderSheetOptions {
  readonly showCropMarks?: boolean;
}

/**
 * Renders the 300 DPI multi-up print sheet with tiled photos and optional hairline corner crop marks.
 */
export function renderPrintSheetToCanvas(
  canvas: HTMLCanvasElement,
  photoCanvas: HTMLCanvasElement,
  layout: SheetTilingLayout,
  options: RenderSheetOptions = {},
): void {
  const { widthPx, heightPx } = layout.sheet;
  if (canvas.width !== widthPx || canvas.height !== heightPx) {
    canvas.width = widthPx;
    canvas.height = heightPx;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, widthPx, heightPx);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  for (const tile of layout.tiles) {
    if (layout.rotatedTiles) {
      ctx.save();
      ctx.translate(tile.x + tile.width / 2, tile.y + tile.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(photoCanvas, -tile.height / 2, -tile.width / 2, tile.height, tile.width);
      ctx.restore();
    } else {
      ctx.drawImage(photoCanvas, tile.x, tile.y, tile.width, tile.height);
    }
  }

  if (options.showCropMarks !== false && layout.tiles.length > 0) {
    // Crisp light hairline frame + corner scissor crop marks around each tile
    const markLen = Math.max(14, Math.round(Math.min(widthPx, heightPx) * 0.015));
    ctx.strokeStyle = '#9ca3af';
    ctx.lineWidth = Math.max(1, Math.round(widthPx / 1200));

    for (const tile of layout.tiles) {
      // Subtle hairline cut outline
      ctx.strokeRect(tile.x + 0.5, tile.y + 0.5, tile.width - 1, tile.height - 1);
    }

    // Darker corner tick marks for precise scissor/trimmer alignment
    ctx.strokeStyle = '#3f3f46';
    ctx.lineWidth = Math.max(1.5, Math.round(widthPx / 900));
    ctx.beginPath();
    for (const tile of layout.tiles) {
      const left = tile.x;
      const right = tile.x + tile.width;
      const top = tile.y;
      const bottom = tile.y + tile.height;

      // Top-left corner
      ctx.moveTo(left, top + markLen);
      ctx.lineTo(left, top);
      ctx.lineTo(left + markLen, top);
      // Top-right corner
      ctx.moveTo(right - markLen, top);
      ctx.lineTo(right, top);
      ctx.lineTo(right, top + markLen);
      // Bottom-left corner
      ctx.moveTo(left, bottom - markLen);
      ctx.lineTo(left, bottom);
      ctx.lineTo(left + markLen, bottom);
      // Bottom-right corner
      ctx.moveTo(right - markLen, bottom);
      ctx.lineTo(right, bottom);
      ctx.lineTo(right, bottom - markLen);
    }
    ctx.stroke();
  }

  ctx.restore();
}
