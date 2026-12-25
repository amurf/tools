import {
  hitTestOverlayRects,
  moveOverlayRect,
  resizeOverlayRect,
  type NormalizedBox,
  type OverlayBoxBounds,
} from '@suite/core';
import type { AcroFormFieldDescriptor, FillAnnotation } from './fill-engine.ts';

export type FillToolMode = 'select' | 'text' | 'check' | 'cross' | 'bullet' | 'date' | 'sign';

export type FillPageHitTarget =
  | { readonly kind: 'annotation-delete'; readonly annotationId: string }
  | { readonly kind: 'annotation-resize'; readonly annotationId: string }
  | { readonly kind: 'annotation-move'; readonly annotationId: string }
  | { readonly kind: 'field'; readonly fieldName: string; readonly optionValue?: string };

const FILL_BOUNDS: OverlayBoxBounds = {
  minWidth: 0.03,
  minHeight: 0.02,
};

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
  return moveOverlayRect(rect, dx, dy, FILL_BOUNDS);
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
  return resizeOverlayRect(startRect, pointerX, pointerY, {
    ...FILL_BOUNDS,
    aspectRatio: options.aspectRatio,
    pageAspectRatio: options.pageAspectRatio,
    lockAspect: options.lockAspect,
  });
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
  const pageAnnotations = annotations
    .filter((ann) => ann.pageIndex === pageIndex)
    .map((ann) => ({
      id: ann.id,
      rect: ann.rect,
      hitPadPx: ann.kind === 'mark' ? 10 : 6,
    }));

  // 1 & 2. Hit-test selected annotation >= 44x44px handles, then annotation bodies (topmost wins)
  const overlayHit = hitTestOverlayRects({
    items: pageAnnotations,
    selectedId: selectedAnnotationId,
    point,
    viewport,
  });
  if (overlayHit) {
    return {
      kind: `annotation-${overlayHit.target}`,
      annotationId: overlayHit.id,
    };
  }

  // 3. Check AcroForm field widgets on the active page
  const px = point.x * viewport.width;
  const py = point.y * viewport.height;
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
