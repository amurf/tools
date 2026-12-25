import type { NormalizedBox } from '@suite/core';
import type { AcroFormFieldDescriptor, FillAnnotation } from './fill-engine.ts';

export type FillToolMode = 'select' | 'text' | 'check' | 'cross' | 'bullet' | 'date' | 'sign';

export type FillPageHitTarget =
  | { readonly kind: 'annotation-delete'; readonly annotationId: string }
  | { readonly kind: 'annotation-resize'; readonly annotationId: string }
  | { readonly kind: 'annotation-move'; readonly annotationId: string }
  | { readonly kind: 'field'; readonly fieldName: string; readonly optionValue?: string };

const MIN_TOUCH_HANDLE_RADIUS_PX = 22; // >= 44x44px touch target
const MIN_BOX_WIDTH = 0.03;
const MIN_BOX_HEIGHT = 0.02;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function buildFilledFilename(originalName: string): string {
  const trimmed = originalName.trim();
  const baseOnly = trimmed.split(/[/\\]/).pop() ?? '';
  const stripped = baseOnly.replace(/\.pdf$/i, '').trim();
  const safeBase = stripped.length > 0 ? stripped : 'document';
  return `${safeBase}-filled.pdf`;
}

export function createClickAnnotationRect(
  point: { readonly x: number; readonly y: number },
  kind: 'text' | 'mark' | 'date' | 'signature',
  options?: { readonly aspectRatio?: number; readonly pageAspectRatio?: number },
): NormalizedBox {
  let width = 0.28;
  let height = 0.052;

  if (kind === 'mark') {
    width = 0.045;
    height = 0.036;
  } else if (kind === 'date') {
    width = 0.2;
    height = 0.048;
  } else if (kind === 'signature') {
    const aspect = Math.max(0.6, Math.min(6, options?.aspectRatio ?? 2.6));
    const pageAspect = Math.max(0.4, Math.min(2.5, options?.pageAspectRatio ?? 0.77));
    width = 0.26;
    height = clamp((width * pageAspect) / aspect, 0.04, 0.22);
  }

  const x = clamp(point.x - width / 2, 0, Math.max(0, 1 - width));
  const y = clamp(point.y - height / 2, 0, Math.max(0, 1 - height));
  return { x, y, width, height };
}

export function moveFillRect(rect: NormalizedBox, dx: number, dy: number): NormalizedBox {
  const width = clamp(rect.width, MIN_BOX_WIDTH, 1);
  const height = clamp(rect.height, MIN_BOX_HEIGHT, 1);
  const x = clamp(rect.x + dx, 0, Math.max(0, 1 - width));
  const y = clamp(rect.y + dy, 0, Math.max(0, 1 - height));
  return { x, y, width, height };
}

export function nudgeFillRect(rect: NormalizedBox, dx: number, dy: number): NormalizedBox {
  return moveFillRect(rect, dx, dy);
}

export function resizeFillRect(
  startRect: NormalizedBox,
  pointerX: number,
  pointerY: number,
  options: {
    readonly aspectRatio: number;
    readonly pageAspectRatio: number;
    readonly lockAspect: boolean;
  },
): NormalizedBox {
  const maxWidth = Math.max(MIN_BOX_WIDTH, 1 - startRect.x);
  const maxHeight = Math.max(MIN_BOX_HEIGHT, 1 - startRect.y);
  const nextWidth = clamp(pointerX - startRect.x, MIN_BOX_WIDTH, maxWidth);

  if (options.lockAspect) {
    const safeAspect = Math.max(0.3, options.aspectRatio);
    const safePageAspect = Math.max(0.3, options.pageAspectRatio);
    const derivedHeight = (nextWidth * safePageAspect) / safeAspect;
    if (derivedHeight <= maxHeight) {
      return {
        x: startRect.x,
        y: startRect.y,
        width: nextWidth,
        height: clamp(derivedHeight, MIN_BOX_HEIGHT, maxHeight),
      };
    }
    const clampedHeight = maxHeight;
    const adjustedWidth = clamp(
      (clampedHeight * safeAspect) / safePageAspect,
      MIN_BOX_WIDTH,
      maxWidth,
    );
    return {
      x: startRect.x,
      y: startRect.y,
      width: adjustedWidth,
      height: clampedHeight,
    };
  }

  const nextHeight = clamp(pointerY - startRect.y, MIN_BOX_HEIGHT, maxHeight);
  return {
    x: startRect.x,
    y: startRect.y,
    width: nextWidth,
    height: nextHeight,
  };
}

export function hitTestFillPage(params: {
  readonly pageIndex: number;
  readonly point: { readonly x: number; readonly y: number };
  readonly viewport: { readonly width: number; readonly height: number };
  readonly annotations: readonly FillAnnotation[];
  readonly selectedAnnotationId: string | null;
  readonly fields: readonly AcroFormFieldDescriptor[];
}): FillPageHitTarget | null {
  const { pageIndex, point, viewport, annotations, selectedAnnotationId, fields } = params;
  const px = point.x * viewport.width;
  const py = point.y * viewport.height;

  const pageAnnotations = annotations.filter((ann) => ann.pageIndex === pageIndex);

  // 1. Check handles on the currently selected annotation first (>= 44x44px touch radius).
  // When both handle hit areas overlap on short annotations, pick whichever center is strictly closer.
  if (selectedAnnotationId) {
    const selected = pageAnnotations.find((ann) => ann.id === selectedAnnotationId);
    if (selected) {
      const rightPx = (selected.rect.x + selected.rect.width) * viewport.width;
      const topPx = selected.rect.y * viewport.height;
      const bottomPx = (selected.rect.y + selected.rect.height) * viewport.height;

      const distDelete = Math.hypot(px - rightPx, py - topPx);
      const distResize = Math.hypot(px - rightPx, py - bottomPx);
      const hitDelete = distDelete <= MIN_TOUCH_HANDLE_RADIUS_PX;
      const hitResize = distResize <= MIN_TOUCH_HANDLE_RADIUS_PX;

      if (hitDelete && hitResize) {
        return {
          kind: distResize < distDelete ? 'annotation-resize' : 'annotation-delete',
          annotationId: selected.id,
        };
      }
      if (hitDelete) {
        return { kind: 'annotation-delete', annotationId: selected.id };
      }
      if (hitResize) {
        return { kind: 'annotation-resize', annotationId: selected.id };
      }
    }
  }

  // 2. Check annotations in reverse paint order (topmost wins)
  for (let i = pageAnnotations.length - 1; i >= 0; i--) {
    const ann = pageAnnotations[i];
    if (!ann) continue;
    const left = ann.rect.x * viewport.width;
    const right = (ann.rect.x + ann.rect.width) * viewport.width;
    const top = ann.rect.y * viewport.height;
    const bottom = (ann.rect.y + ann.rect.height) * viewport.height;

    const pad = ann.kind === 'mark' ? 10 : 6;
    if (px >= left - pad && px <= right + pad && py >= top - pad && py <= bottom + pad) {
      return { kind: 'annotation-move', annotationId: ann.id };
    }
  }

  // 3. Check AcroForm field widgets on the active page
  for (const field of fields) {
    for (const widget of field.widgets) {
      if (widget.pageIndex !== pageIndex) continue;
      const left = widget.rect.x * viewport.width;
      const right = (widget.rect.x + widget.rect.width) * viewport.width;
      const top = widget.rect.y * viewport.height;
      const bottom = (widget.rect.y + widget.rect.height) * viewport.height;
      const pad = 4;
      if (px >= left - pad && px <= right + pad && py >= top - pad && py <= bottom + pad) {
        return {
          kind: 'field',
          fieldName: field.name,
          ...(widget.optionValue !== undefined ? { optionValue: widget.optionValue } : {}),
        };
      }
    }
  }

  return null;
}
