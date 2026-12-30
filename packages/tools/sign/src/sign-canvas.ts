import { clampNumber, drawOverlaySelectionHandles, SIGNATURE_INK_STYLES } from '@tools/core';
import type { SignatureInkColor } from '@tools/engine-pdf';
import type { PlacedStamp } from './sign-types.ts';

export const getInkCssColor = (color: SignatureInkColor | undefined): string =>
  SIGNATURE_INK_STYLES[color ?? 'black'].css;

export interface DrawSignStageOptions {
  readonly canvas: HTMLCanvasElement;
  readonly pageImage: HTMLImageElement;
  readonly pageStamps: readonly PlacedStamp[];
  readonly selectedStampId: string | null;
  readonly stampImages: ReadonlyMap<string, HTMLImageElement>;
}

export function drawSignStageCanvas(options: DrawSignStageOptions): void {
  const { canvas, pageImage, pageStamps, selectedStampId, stampImages } = options;
  if (pageImage.naturalWidth <= 0 || pageImage.naturalHeight <= 0) return;
  if (canvas.width !== pageImage.naturalWidth || canvas.height !== pageImage.naturalHeight) {
    canvas.width = pageImage.naturalWidth;
    canvas.height = pageImage.naturalHeight;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(pageImage, 0, 0, w, h);

  const scale = clampNumber(w / 640, 1, 2.2);
  for (const s of pageStamps) {
    const [sx, sy, sw, sh] = [s.rect.x * w, s.rect.y * h, s.rect.width * w, s.rect.height * h];
    if (s.kind === 'image') {
      const img = stampImages.get(s.assetId);
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) ctx.drawImage(img, sx, sy, sw, sh);
    } else if (s.text) {
      ctx.save();
      ctx.font = `500 ${clampNumber(sh * 0.72, 12, 48)}px -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif`;
      ctx.fillStyle = getInkCssColor(s.inkColor);
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(s.text, sx, sy + sh * 0.84, sw);
      ctx.restore();
    }
    if (s.id === selectedStampId) {
      drawOverlaySelectionHandles(ctx, { x: sx, y: sy, width: sw, height: sh }, scale);
    }
  }
}
