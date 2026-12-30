import {
  clampNumber,
  hitTestOverlayRects,
  type NormalizedBox,
  type OverlayBoxBounds,
} from '@tools/core';
import type { AcroFormFieldDescriptor, FillAnnotation } from './fill-engine.ts';

export type FillToolMode = 'select' | 'text' | 'check' | 'cross' | 'bullet' | 'date' | 'sign';
export type FillPageHitTarget =
  | { readonly kind: 'annotation-delete'; readonly annotationId: string }
  | { readonly kind: 'annotation-resize'; readonly annotationId: string }
  | { readonly kind: 'annotation-move'; readonly annotationId: string }
  | { readonly kind: 'field'; readonly fieldName: string; readonly optionValue?: string };

export const FILL_OVERLAY_BOUNDS: OverlayBoxBounds = { minWidth: 0.03, minHeight: 0.02 };

const CLICK_SIZES = { text: [0.28, 0.052], mark: [0.045, 0.036], date: [0.2, 0.048] } as const;
const clampFinite = (v: number, min: number, max: number): number =>
  Number.isFinite(v) ? clampNumber(v, min, max) : min;

export function buildFilledFilename(originalName: string): string {
  const base = (originalName.trim().split(/[/\\]/).pop() ?? '').replace(/\.pdf$/i, '').trim();
  return `${base.length > 0 ? base : 'document'}-filled.pdf`;
}

export function createClickAnnotationRect(
  point: { readonly x: number; readonly y: number },
  kind: 'text' | 'mark' | 'date' | 'signature',
  options?: { readonly aspectRatio?: number; readonly pageAspectRatio?: number },
): NormalizedBox {
  const [width, height] =
    kind === 'signature'
      ? [
          0.26,
          clampFinite(
            (0.26 * clampNumber(options?.pageAspectRatio ?? 0.77, 0.4, 2.5)) /
              clampNumber(options?.aspectRatio ?? 2.6, 0.6, 6),
            0.04,
            0.22,
          ),
        ]
      : CLICK_SIZES[kind];
  return {
    x: clampFinite(point.x - width / 2, 0, Math.max(0, 1 - width)),
    y: clampFinite(point.y - height / 2, 0, Math.max(0, 1 - height)),
    width,
    height,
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
  const hit = hitTestOverlayRects({
    items: annotations
      .filter((a) => a.pageIndex === pageIndex)
      .map((a) => ({ id: a.id, rect: a.rect, hitPadPx: a.kind === 'mark' ? 10 : 6 })),
    selectedId: selectedAnnotationId,
    point,
    viewport,
  });
  if (hit) return { kind: `annotation-${hit.target}`, annotationId: hit.id };

  const px = point.x * viewport.width;
  const py = point.y * viewport.height;
  for (const field of fields) {
    for (const w of field.widgets) {
      if (w.pageIndex !== pageIndex) continue;
      if (
        px >= w.rect.x * viewport.width - 4 &&
        px <= (w.rect.x + w.rect.width) * viewport.width + 4 &&
        py >= w.rect.y * viewport.height - 4 &&
        py <= (w.rect.y + w.rect.height) * viewport.height + 4
      ) {
        return {
          kind: 'field',
          fieldName: field.name,
          ...(w.optionValue !== undefined ? { optionValue: w.optionValue } : {}),
        };
      }
    }
  }
  return null;
}
