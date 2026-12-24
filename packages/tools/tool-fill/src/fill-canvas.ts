import type { SignatureInkColor } from '@suite/engine-pdf';
import type { AcroFormFieldDescriptor, FillAnnotation, FormFieldValues } from './fill-engine.ts';

const INK_CSS_MAP: Readonly<Record<SignatureInkColor, string>> = {
  black: '#111114',
  navy: '#16336e',
};

export function getFillInkCss(color: SignatureInkColor): string {
  return INK_CSS_MAP[color];
}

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

/**
 * Renders the active PDF page, interactive AcroForm field highlight outlines + live edited values,
 * placed free-text/mark/date/signature annotations, and CSP-safe >=44px touch selection handles
 * directly onto `<canvas>` (zero inline `:style` positioning).
 */
export function drawFillStageCanvas(options: DrawFillPageOptions): void {
  const {
    canvas,
    pageImage,
    pageIndex,
    pageVisualHeightPt,
    fields,
    fieldValues,
    selectedFieldName,
    annotations,
    selectedAnnotationId,
    signatureImages,
  } = options;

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

  const pxPerPt = h / Math.max(100, pageVisualHeightPt);
  const scaleUi = Math.max(1, Math.min(2.2, w / 640));

  // 1. Draw AcroForm field outlines and live edited previews
  for (const field of fields) {
    const isSelected = field.name === selectedFieldName;
    const rawValue = fieldValues[field.name];
    const initialValue = field.kind === 'checkbox' ? field.checked : field.value;
    const isModified = rawValue !== undefined && rawValue !== initialValue;

    for (const widget of field.widgets) {
      if (widget.pageIndex !== pageIndex) continue;
      const fx = widget.rect.x * w;
      const fy = widget.rect.y * h;
      const fw = widget.rect.width * w;
      const fh = widget.rect.height * h;

      ctx.save();
      const willDrawWidgetValue =
        (field.kind === 'checkbox' && rawValue === true) ||
        (field.kind === 'radio' &&
          typeof rawValue === 'string' &&
          Boolean(widget.optionValue) &&
          rawValue === widget.optionValue) ||
        (field.kind !== 'checkbox' &&
          field.kind !== 'radio' &&
          typeof rawValue === 'string' &&
          rawValue.length > 0);

      if (isModified || willDrawWidgetValue) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(fx, fy, fw, fh);
      }

      ctx.fillStyle = isSelected ? 'rgba(24, 24, 27, 0.10)' : 'rgba(59, 130, 246, 0.08)';
      ctx.fillRect(fx, fy, fw, fh);

      ctx.strokeStyle = isSelected ? '#18181b' : 'rgba(37, 99, 235, 0.55)';
      ctx.lineWidth = (isSelected ? 2 : 1.1) * scaleUi;
      ctx.strokeRect(fx, fy, fw, fh);

      // Render live edited field preview inside widget box
      if (field.kind === 'checkbox') {
        if (rawValue === true) {
          ctx.strokeStyle = '#111114';
          ctx.lineWidth = Math.max(2, Math.min(fw, fh) * 0.16);
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(fx + fw * 0.2, fy + fh * 0.55);
          ctx.lineTo(fx + fw * 0.42, fy + fh * 0.78);
          ctx.lineTo(fx + fw * 0.82, fy + fh * 0.24);
          ctx.stroke();
        }
      } else if (field.kind === 'radio') {
        if (typeof rawValue === 'string' && widget.optionValue && rawValue === widget.optionValue) {
          ctx.fillStyle = '#111114';
          ctx.beginPath();
          ctx.arc(fx + fw / 2, fy + fh / 2, Math.max(2.5, Math.min(fw, fh) * 0.28), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (typeof rawValue === 'string' && rawValue.length > 0) {
        ctx.beginPath();
        ctx.rect(fx + 2, fy + 1, Math.max(2, fw - 4), Math.max(2, fh - 2));
        ctx.clip();

        const fontSize =
          field.kind === 'text' && field.multiline
            ? Math.max(11, Math.min(20, 12 * pxPerPt))
            : Math.max(10, Math.min(24, fh * 0.68));
        ctx.font = `400 ${fontSize}px -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif`;
        ctx.fillStyle = '#111114';
        ctx.textBaseline = 'top';
        const lines = rawValue.split(/\r?\n/);
        const padX = Math.max(3, 3 * scaleUi);
        const startY =
          field.kind === 'text' && field.multiline
            ? fy + Math.max(2, 3 * scaleUi)
            : fy + Math.max(1, (fh - fontSize) / 2);

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] ?? '';
          ctx.fillText(line, fx + padX, startY + i * fontSize * 1.24, Math.max(8, fw - padX * 2));
        }
      }

      ctx.restore();
    }
  }

  // 2. Draw flat-PDF annotations (text, date, marks, signatures)
  const pageAnnotations = annotations.filter((ann) => ann.pageIndex === pageIndex);

  for (const ann of pageAnnotations) {
    const ax = ann.rect.x * w;
    const ay = ann.rect.y * h;
    const aw = ann.rect.width * w;
    const ah = ann.rect.height * h;

    ctx.save();
    if (ann.kind === 'signature') {
      const img = signatureImages.get(ann.id);
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        ctx.drawImage(img, ax, ay, aw, ah);
      }
    } else if (ann.kind === 'mark') {
      const color = getFillInkCss(ann.inkColor);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const minDim = Math.max(8, Math.min(aw, ah));
      ctx.lineWidth = Math.max(2, minDim * 0.15);

      if (ann.markSymbol === 'check') {
        ctx.beginPath();
        ctx.moveTo(ax + aw * 0.14, ay + ah * 0.54);
        ctx.lineTo(ax + aw * 0.4, ay + ah * 0.82);
        ctx.lineTo(ax + aw * 0.88, ay + ah * 0.18);
        ctx.stroke();
      } else if (ann.markSymbol === 'cross') {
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
      const fontSizePx = Math.max(10, ann.fontSize * pxPerPt);
      const weight = ann.fontWeight === 'bold' ? '700' : '400';
      ctx.font = `${weight} ${fontSizePx}px -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif`;
      ctx.fillStyle = getFillInkCss(ann.inkColor);
      ctx.textBaseline = 'alphabetic';

      const lines = (ann.text || 'Text').split(/\r?\n/);
      const firstLineOffset =
        lines.length === 1 ? Math.min(ah * 0.82, fontSizePx * 0.96) : fontSizePx * 0.96;

      if (!ann.text) {
        ctx.globalAlpha = 0.4;
      }
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? '';
        ctx.fillText(line, ax, ay + firstLineOffset + i * fontSizePx * 1.24);
      }
    }
    ctx.restore();

    // Draw selection box + delete (top-right) & resize (bottom-right) handles
    if (ann.id === selectedAnnotationId) {
      ctx.save();
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 1.75 * scaleUi;
      ctx.setLineDash([5 * scaleUi, 4 * scaleUi]);
      ctx.strokeRect(ax, ay, aw, ah);
      ctx.setLineDash([]);

      const handleR = 11 * scaleUi;

      // Delete handle (top-right)
      const delX = ax + aw;
      const delY = ay;
      ctx.beginPath();
      ctx.arc(delX, delY, handleR, 0, Math.PI * 2);
      ctx.fillStyle = '#dc2626';
      ctx.fill();
      ctx.lineWidth = 2 * scaleUi;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      const cross = 4 * scaleUi;
      ctx.beginPath();
      ctx.moveTo(delX - cross, delY - cross);
      ctx.lineTo(delX + cross, delY + cross);
      ctx.moveTo(delX + cross, delY - cross);
      ctx.lineTo(delX - cross, delY + cross);
      ctx.stroke();

      // Resize handle (bottom-right)
      const resX = ax + aw;
      const resY = ay + ah;
      ctx.beginPath();
      ctx.arc(resX, resY, handleR, 0, Math.PI * 2);
      ctx.fillStyle = '#18181b';
      ctx.fill();
      ctx.lineWidth = 2 * scaleUi;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      const arrow = 4 * scaleUi;
      ctx.beginPath();
      ctx.moveTo(resX - arrow, resY - arrow);
      ctx.lineTo(resX + arrow, resY + arrow);
      ctx.moveTo(resX + arrow, resY - arrow * 0.2);
      ctx.lineTo(resX + arrow, resY + arrow);
      ctx.lineTo(resX - arrow * 0.2, resY + arrow);
      ctx.stroke();

      ctx.restore();
    }
  }
}
