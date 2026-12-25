import { describe, expect, it } from 'vite-plus/test';
import type { AcroFormFieldDescriptor, FillAnnotation } from './fill-engine.ts';
import {
  buildFilledFilename,
  createClickAnnotationRect,
  hitTestFillPage,
  moveFillRect,
  nudgeFillRect,
  resizeFillRect,
} from './fill-state.ts';

describe('fill-state geometry, hit-testing, and filename helpers', () => {
  it('builds safe <name>-filled.pdf filenames', () => {
    expect(buildFilledFilename('W-9 Tax Form.pdf')).toBe('W-9 Tax Form-filled.pdf');
    expect(buildFilledFilename('lease.PDF')).toBe('lease-filled.pdf');
    expect(buildFilledFilename('')).toBe('document-filled.pdf');
    expect(buildFilledFilename('  /path/intake.pdf  ')).toBe('intake-filled.pdf');
  });

  it('creates clamped placement rectangles centered around a page click point', () => {
    const textRect = createClickAnnotationRect({ x: 0.98, y: 0.98 }, 'text');
    expect(textRect.x + textRect.width).toBeLessThanOrEqual(1);
    expect(textRect.y + textRect.height).toBeLessThanOrEqual(1);
    expect(textRect.x).toBeGreaterThanOrEqual(0);
    expect(textRect.y).toBeGreaterThanOrEqual(0);

    const markRect = createClickAnnotationRect({ x: 0.5, y: 0.5 }, 'mark');
    expect(markRect.width).toBeLessThan(0.08);
    expect(markRect.height).toBeLessThan(0.08);
  });

  it('moves, nudges, and resizes rects while staying inside [0, 1] page bounds', () => {
    const start = { x: 0.2, y: 0.2, width: 0.3, height: 0.1 };
    expect(moveFillRect(start, 0.9, -0.5)).toEqual({
      x: 0.7,
      y: 0,
      width: 0.3,
      height: 0.1,
    });

    const nudged = nudgeFillRect(start, 0.01, -0.02);
    expect(nudged.x).toBeCloseTo(0.21, 5);
    expect(nudged.y).toBeCloseTo(0.18, 5);

    const resized = resizeFillRect(start, 0.65, 0.4, {
      aspectRatio: 2.5,
      pageAspectRatio: 0.75,
      lockAspect: false,
    });
    expect(resized.width).toBeCloseTo(0.45, 5);
    expect(resized.height).toBeCloseTo(0.2, 5);

    const lockedResize = resizeFillRect(start, 0.6, 0.5, {
      aspectRatio: 2,
      pageAspectRatio: 0.75,
      lockAspect: true,
    });
    // Width = 0.4; locked height = 0.4 * pageAspectRatio / aspectRatio = 0.4 * 0.75 / 2 = 0.15
    expect(lockedResize.width).toBeCloseTo(0.4, 5);
    expect(lockedResize.height).toBeCloseTo(0.15, 5);
  });

  it('hit-tests selected annotation delete/resize handles (>= 44px touch radius), annotations, and AcroForm widgets', () => {
    const viewport = { width: 600, height: 800 };
    const annotations: readonly FillAnnotation[] = [
      {
        id: 'ann-1',
        kind: 'text',
        pageIndex: 0,
        rect: { x: 0.2, y: 0.2, width: 0.3, height: 0.08 },
        text: 'Hello',
        fontSize: 12,
        inkColor: 'black',
        fontWeight: 'regular',
      },
    ];
    const fields: readonly AcroFormFieldDescriptor[] = [
      {
        kind: 'radio',
        name: 'filing_status',
        readOnly: false,
        value: '',
        options: ['individual', 'llc'],
        widgets: [
          {
            pageIndex: 0,
            rect: { x: 0.1, y: 0.6, width: 0.05, height: 0.03 },
            optionValue: 'individual',
          },
          {
            pageIndex: 0,
            rect: { x: 0.3, y: 0.6, width: 0.05, height: 0.03 },
            optionValue: 'llc',
          },
        ],
      },
    ];

    // Top-right corner of selected ann-1 -> delete handle (with >= 22px half-size = 44px touch target)
    const delHit = hitTestFillPage({
      pageIndex: 0,
      point: { x: 0.5 + 15 / 600, y: 0.2 - 10 / 800 },
      viewport,
      annotations,
      selectedAnnotationId: 'ann-1',
      fields,
    });
    expect(delHit).toEqual({ kind: 'annotation-delete', annotationId: 'ann-1' });

    // Bottom-right corner of selected ann-1 -> resize handle
    const resHit = hitTestFillPage({
      pageIndex: 0,
      point: { x: 0.5, y: 0.28 },
      viewport,
      annotations,
      selectedAnnotationId: 'ann-1',
      fields,
    });
    expect(resHit).toEqual({ kind: 'annotation-resize', annotationId: 'ann-1' });

    // Body of ann-1 -> move
    const moveHit = hitTestFillPage({
      pageIndex: 0,
      point: { x: 0.3, y: 0.24 },
      viewport,
      annotations,
      selectedAnnotationId: 'ann-1',
      fields,
    });
    expect(moveHit).toEqual({ kind: 'annotation-move', annotationId: 'ann-1' });

    // Second radio widget -> field hit with optionValue 'llc'
    const radioHit = hitTestFillPage({
      pageIndex: 0,
      point: { x: 0.32, y: 0.615 },
      viewport,
      annotations,
      selectedAnnotationId: null,
      fields,
    });
    expect(radioHit).toEqual({
      kind: 'field',
      fieldName: 'filing_status',
      optionValue: 'llc',
    });

    // Empty area -> null
    const miss = hitTestFillPage({
      pageIndex: 0,
      point: { x: 0.9, y: 0.9 },
      viewport,
      annotations,
      selectedAnnotationId: null,
      fields,
    });
    expect(miss).toBeNull();
  });

  it('prefers the closer handle on short checkmarks so resizing never accidentally deletes', () => {
    const viewport = { width: 600, height: 800 };
    // Short checkmark (0.025 * 800 = 20px tall < 22px touch handle radius)
    const shortMark: readonly FillAnnotation[] = [
      {
        id: 'mark-1',
        kind: 'mark',
        markSymbol: 'check',
        pageIndex: 0,
        rect: { x: 0.4, y: 0.4, width: 0.045, height: 0.025 },
        inkColor: 'black',
      },
    ];

    expect(
      hitTestFillPage({
        pageIndex: 0,
        point: { x: 0.445, y: 0.425 },
        viewport,
        annotations: shortMark,
        selectedAnnotationId: 'mark-1',
        fields: [],
      }),
    ).toEqual({ kind: 'annotation-resize', annotationId: 'mark-1' });

    expect(
      hitTestFillPage({
        pageIndex: 0,
        point: { x: 0.445, y: 0.4 },
        viewport,
        annotations: shortMark,
        selectedAnnotationId: 'mark-1',
        fields: [],
      }),
    ).toEqual({ kind: 'annotation-delete', annotationId: 'mark-1' });
  });
});
