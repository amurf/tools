import { drawOverlaySelectionHandles } from '@suite/core';
import type { SignatureInkColor } from '@suite/engine-pdf';
import type { PlacedStamp } from './sign-types.ts';

const INK_CSS_MAP: Readonly<Record<SignatureInkColor, string>> = {
  black: '#111114',
  navy: '#16336e',
};

export function getInkCssColor(color: SignatureInkColor | undefined): string {
  return color ? INK_CSS_MAP[color] : INK_CSS_MAP.black;
}

export interface DrawSignStageOptions {
  readonly canvas: HTMLCanvasElement;
  readonly pageImage: HTMLImageElement;
  readonly pageStamps: readonly PlacedStamp[];
  readonly selectedStampId: string | null;
  readonly stampImages: ReadonlyMap<string, HTMLImageElement>;
}

/**
 * Renders the active PDF page, all placed image/text stamps, and CSP-safe selection/resize/delete
 * handles directly onto an HTML `<canvas>` (zero inline `:style` positioning).
 */
export function drawSignStageCanvas(options: DrawSignStageOptions): void {
  const { canvas, pageImage, pageStamps, selectedStampId, stampImages } = options;
  if (pageImage.naturalWidth <= 0 || pageImage.naturalHeight <= 0) return;

  if (canvas.width !== pageImage.naturalWidth || canvas.height !== pageImage.naturalHeight) {
    canvas.width = pageImage.naturalWidth;
    canvas.height = pageImage.naturalHeight;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(pageImage, 0, 0, w, h);

  // Scale handle visuals cleanly relative to canvas resolution
  const rectScale = Math.max(1, Math.min(2.2, w / 640));

  for (const stamp of pageStamps) {
    const sx = stamp.rect.x * w;
    const sy = stamp.rect.y * h;
    const sw = stamp.rect.width * w;
    const sh = stamp.rect.height * h;

    if (stamp.kind === 'image') {
      const img = stampImages.get(stamp.assetId);
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        ctx.drawImage(img, sx, sy, sw, sh);
      }
    } else if (stamp.text) {
      ctx.save();
      const fontSize = Math.max(12, Math.min(48, sh * 0.72));
      ctx.font = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif`;
      ctx.fillStyle = getInkCssColor(stamp.inkColor);
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(stamp.text, sx, sy + sh * 0.84, sw);
      ctx.restore();
    }

    if (stamp.id === selectedStampId) {
      drawOverlaySelectionHandles(ctx, { x: sx, y: sy, width: sw, height: sh }, rectScale);
    }
  }
}
