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

export function paintQuadraticBezierStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: readonly InkStroke[],
  options: PaintQuadraticBezierOptions = {},
): void {
  const css = SIGNATURE_INK_STYLES[options.color ?? 'black'].css;
  const scale = options.scale ?? 1;
  const ox = options.offsetX ?? 0;
  const oy = options.offsetY ?? 0;
  const lw = (options.lineWidth ?? 2.6) * scale;
  const px = (x: number): number => (x - ox) * scale;
  const py = (y: number): number => (y - oy) * scale;

  ctx.save();
  ctx.strokeStyle = css;
  ctx.fillStyle = css;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of strokes) {
    const first = stroke[0];
    if (!first) continue;
    ctx.beginPath();
    if (stroke.length === 1) {
      ctx.arc(px(first.x), py(first.y), lw / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.moveTo(px(first.x), py(first.y));
    for (let i = 1; i < stroke.length - 1; i += 1) {
      const cur = stroke[i];
      const next = stroke[i + 1];
      if (!cur || !next) continue;
      ctx.quadraticCurveTo(
        px(cur.x),
        py(cur.y),
        px((cur.x + next.x) / 2),
        py((cur.y + next.y) / 2),
      );
    }
    const last = stroke.at(-1);
    if (last) ctx.lineTo(px(last.x), py(last.y));
    ctx.stroke();
  }
  ctx.restore();
}
