export type SignatureInkColor = 'black' | 'navy';

export interface SignatureInkStyle {
  readonly css: string;
  readonly rgb: readonly [number, number, number];
}

export const SIGNATURE_INK_STYLES: Readonly<Record<SignatureInkColor, SignatureInkStyle>> = {
  black: { css: '#111114', rgb: [0.067, 0.067, 0.078] },
  navy: { css: '#16336e', rgb: [0.086, 0.2, 0.431] },
};

export const TYPED_SIGNATURE_FONT_STACK =
  "'Snell Roundhand', 'Apple Chancery', 'Brush Script MT', 'Segoe Script', 'URW Chancery L', 'Palatino', Georgia, serif";

export interface InkPoint {
  readonly x: number;
  readonly y: number;
}

export type InkStroke = readonly InkPoint[];

export interface PaintQuadraticBezierOptions {
  readonly color?: SignatureInkColor;
  readonly lineWidth?: number;
  readonly offsetX?: number;
  readonly offsetY?: number;
  readonly scale?: number;
}

/**
 * Paints smooth quadratic Bézier midpoint ink strokes onto a 2D canvas context.
 * Shared between `@suite/ui`'s `<SignaturePad>` preview and `@suite/engine-pdf`'s high-DPI PNG exporter.
 */
export function paintQuadraticBezierStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: readonly InkStroke[],
  options: PaintQuadraticBezierOptions = {},
): void {
  const colorStyle = SIGNATURE_INK_STYLES[options.color ?? 'black'];
  const scale = options.scale ?? 1;
  const offsetX = options.offsetX ?? 0;
  const offsetY = options.offsetY ?? 0;
  const lineWidth = (options.lineWidth ?? 2.6) * scale;

  ctx.save();
  ctx.strokeStyle = colorStyle.css;
  ctx.fillStyle = colorStyle.css;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    const first = stroke[0];
    if (!first) continue;

    if (stroke.length === 1) {
      ctx.beginPath();
      ctx.arc(
        (first.x - offsetX) * scale,
        (first.y - offsetY) * scale,
        lineWidth / 2,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      continue;
    }

    ctx.beginPath();
    ctx.moveTo((first.x - offsetX) * scale, (first.y - offsetY) * scale);

    if (stroke.length === 2) {
      const second = stroke[1];
      if (second) {
        ctx.lineTo((second.x - offsetX) * scale, (second.y - offsetY) * scale);
      }
      ctx.stroke();
      continue;
    }

    for (let i = 1; i < stroke.length - 1; i += 1) {
      const current = stroke[i];
      const next = stroke[i + 1];
      if (!current || !next) continue;
      const cx = (current.x - offsetX) * scale;
      const cy = (current.y - offsetY) * scale;
      const midX = ((current.x + next.x) / 2 - offsetX) * scale;
      const midY = ((current.y + next.y) / 2 - offsetY) * scale;
      ctx.quadraticCurveTo(cx, cy, midX, midY);
    }

    const last = stroke[stroke.length - 1];
    if (last) {
      ctx.lineTo((last.x - offsetX) * scale, (last.y - offsetY) * scale);
    }
    ctx.stroke();
  }

  ctx.restore();
}
