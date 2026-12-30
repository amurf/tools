import { clampNumber, drawOverlaySelectionHandles, SIGNATURE_INK_STYLES } from '@tools/core';
import type { SignatureInkColor } from '@tools/engine-pdf';
import type { AcroFormFieldDescriptor, FillAnnotation, FormFieldValues } from './fill-engine.ts';

const SANS_FONT = "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif";

export const getFillInkCss = (color: SignatureInkColor): string => SIGNATURE_INK_STYLES[color].css;

export interface DrawFillPageOptions {
  readonly canvas: HTMLCanvasElement;
  readonly pageImage: HTMLImageElement;
  readonly pageIndex: number;
  readonly pageVisualHeightPt: number;
  readonly fields: readonly AcroFormFieldDescriptor[];
  readonly fieldValues: FormFieldValues;
  readonly selectedFieldName: string | null;
  readonly annotations: readonly FillAnnotation[];
  readonly selectedAnnotationId: string | null;
  readonly signatureImages: ReadonlyMap<string, HTMLImageElement>;
}

function drawCheck(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  p: readonly [number, number, number, number, number, number],
): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x + w * p[0], y + h * p[1]);
  ctx.lineTo(x + w * p[2], y + h * p[3]);
  ctx.lineTo(x + w * p[4], y + h * p[5]);
  ctx.stroke();
}

export function drawFillStageCanvas(options: DrawFillPageOptions): void {
  const { canvas, pageImage, pageIndex, fields, fieldValues, annotations } = options;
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

  const pxPerPt = h / Math.max(100, options.pageVisualHeightPt);
  const scaleUi = clampNumber(w / 640, 1, 2.2);

  for (const field of fields) {
    const isSelected = field.name === options.selectedFieldName;
    const raw = fieldValues[field.name];
    const isMod =
      raw !== undefined && raw !== (field.kind === 'checkbox' ? field.checked : field.value);

    for (const widget of field.widgets) {
      if (widget.pageIndex !== pageIndex) continue;
      const [fx, fy, fw, fh] = [
        widget.rect.x * w,
        widget.rect.y * h,
        widget.rect.width * w,
        widget.rect.height * h,
      ];
      const radioHit =
        field.kind === 'radio' &&
        typeof raw === 'string' &&
        Boolean(widget.optionValue) &&
        raw === widget.optionValue;
      const textHit =
        field.kind !== 'checkbox' &&
        field.kind !== 'radio' &&
        typeof raw === 'string' &&
        raw.length > 0;

      ctx.save();
      if (isMod || (field.kind === 'checkbox' && raw === true) || radioHit || textHit) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(fx, fy, fw, fh);
      }
      ctx.fillStyle = isSelected ? 'rgba(24, 24, 27, 0.10)' : 'rgba(59, 130, 246, 0.08)';
      ctx.fillRect(fx, fy, fw, fh);
      ctx.strokeStyle = isSelected ? '#18181b' : 'rgba(37, 99, 235, 0.55)';
      ctx.lineWidth = (isSelected ? 2 : 1.1) * scaleUi;
      ctx.strokeRect(fx, fy, fw, fh);

      if (field.kind === 'checkbox' && raw === true) {
        ctx.strokeStyle = '#111114';
        ctx.lineWidth = Math.max(2, Math.min(fw, fh) * 0.16);
        drawCheck(ctx, fx, fy, fw, fh, [0.2, 0.55, 0.42, 0.78, 0.82, 0.24]);
      } else if (radioHit) {
        ctx.fillStyle = '#111114';
        ctx.beginPath();
        ctx.arc(fx + fw / 2, fy + fh / 2, Math.max(2.5, Math.min(fw, fh) * 0.28), 0, Math.PI * 2);
        ctx.fill();
      } else if (textHit) {
        ctx.beginPath();
        ctx.rect(fx + 2, fy + 1, Math.max(2, fw - 4), Math.max(2, fh - 2));
        ctx.clip();
        const isMulti = field.kind === 'text' && field.multiline;
        const fs = isMulti ? clampNumber(12 * pxPerPt, 11, 20) : clampNumber(fh * 0.68, 10, 24);
        ctx.font = `400 ${fs}px ${SANS_FONT}`;
        ctx.fillStyle = '#111114';
        ctx.textBaseline = 'top';
        const padX = Math.max(3, 3 * scaleUi);
        const startY = isMulti ? fy + Math.max(2, 3 * scaleUi) : fy + Math.max(1, (fh - fs) / 2);
        raw.split(/\r?\n/).forEach((line, i) => {
          ctx.fillText(line, fx + padX, startY + i * fs * 1.24, Math.max(8, fw - padX * 2));
        });
      }
      ctx.restore();
    }
  }

  for (const ann of annotations) {
    if (ann.pageIndex !== pageIndex) continue;
    const [ax, ay, aw, ah] = [
      ann.rect.x * w,
      ann.rect.y * h,
      ann.rect.width * w,
      ann.rect.height * h,
    ];
    ctx.save();
    if (ann.kind === 'signature') {
      const img = options.signatureImages.get(ann.id);
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) ctx.drawImage(img, ax, ay, aw, ah);
    } else if (ann.kind === 'mark') {
      const color = getFillInkCss(ann.inkColor);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      const minDim = Math.max(8, Math.min(aw, ah));
      ctx.lineWidth = Math.max(2, minDim * 0.15);
      if (ann.markSymbol === 'check') {
        drawCheck(ctx, ax, ay, aw, ah, [0.14, 0.54, 0.4, 0.82, 0.88, 0.18]);
      } else if (ann.markSymbol === 'cross') {
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ax + aw * 0.18, ay + ah * 0.18);
        ctx.lineTo(ax + aw * 0.82, ay + ah * 0.82);
        ctx.moveTo(ax + aw * 0.82, ay + ah * 0.18);
        ctx.lineTo(ax + aw * 0.18, ay + ah * 0.82);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(ax + aw * 0.5, ay + ah * 0.5, Math.max(3, minDim * 0.28), 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const fs = Math.max(10, ann.fontSize * pxPerPt);
      ctx.font = `${ann.fontWeight === 'bold' ? '700' : '400'} ${fs}px ${SANS_FONT}`;
      ctx.fillStyle = getFillInkCss(ann.inkColor);
      ctx.textBaseline = 'alphabetic';
      const lines = (ann.text.length > 0 ? ann.text : 'Text').split(/\r?\n/);
      const offset = lines.length === 1 ? Math.min(ah * 0.82, fs * 0.96) : fs * 0.96;
      if (!ann.text) ctx.globalAlpha = 0.4;
      lines.forEach((line, i) => ctx.fillText(line, ax, ay + offset + i * fs * 1.24));
    }
    ctx.restore();
    if (ann.id === options.selectedAnnotationId) {
      drawOverlaySelectionHandles(ctx, { x: ax, y: ay, width: aw, height: ah }, scaleUi);
    }
  }
}
