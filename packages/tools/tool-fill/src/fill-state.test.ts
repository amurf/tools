import { moveOverlayRect } from '@suite/core';
import { describe, expect, it } from 'vite-plus/test';
import type { AcroFormFieldDescriptor, FillAnnotation } from './fill-engine.ts';
import {
  buildFilledFilename,
  createClickAnnotationRect,
  FILL_OVERLAY_BOUNDS,
  hitTestFillPage,
} from './fill-state.ts';

describe('fill-state geometry, hit-testing, and filename helpers', () => {
  it('builds safe <name>-filled.pdf filenames', () => {
    expect(buildFilledFilename('W-9 Tax Form.pdf')).toBe('W-9 Tax Form-filled.pdf');
    expect(buildFilledFilename('lease.PDF')).toBe('lease-filled.pdf');
    expect(buildFilledFilename('')).toBe('document-filled.pdf');
    expect(buildFilledFilename('  /path/intake.pdf  ')).toBe('intake-filled.pdf');
  });

  it('creates clamped placement rectangles centered around a page click point and nudges within bounds', () => {
    const textRect = createClickAnnotationRect({ x: 0.98, y: 0.98 }, 'text');
    expect(textRect.x + textRect.width).toBeLessThanOrEqual(1);
    expect(textRect.y + textRect.height).toBeLessThanOrEqual(1);
    expect(textRect.x).toBeGreaterThanOrEqual(0);
    expect(textRect.y).toBeGreaterThanOrEqual(0);

    const markRect = createClickAnnotationRect({ x: 0.5, y: 0.5 }, 'mark');
    expect(markRect.width).toBeLessThan(0.08);
    expect(markRect.height).toBeLessThan(0.08);

    const nudged = moveOverlayRect(
      { x: 0.2, y: 0.2, width: 0.3, height: 0.1 },
      0.01,
      -0.02,
      FILL_OVERLAY_BOUNDS,
    );
    expect(nudged.x).toBeCloseTo(0.21, 5);
    expect(nudged.y).toBeCloseTo(0.18, 5);
  });

  it('maps overlay hits to fill-specific targets and falls back to AcroForm widget hit-testing', () => {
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

    expect(
      hitTestFillPage({
        pageIndex: 0,
        point: { x: 0.5, y: 0.2 },
        viewport,
        annotations,
        selectedAnnotationId: 'ann-1',
        fields,
      }),
    ).toEqual({ kind: 'annotation-delete', annotationId: 'ann-1' });

    expect(
      hitTestFillPage({
        pageIndex: 0,
        point: { x: 0.5, y: 0.28 },
        viewport,
        annotations,
        selectedAnnotationId: 'ann-1',
        fields,
      }),
    ).toEqual({ kind: 'annotation-resize', annotationId: 'ann-1' });

    expect(
      hitTestFillPage({
        pageIndex: 0,
        point: { x: 0.3, y: 0.24 },
        viewport,
        annotations,
        selectedAnnotationId: 'ann-1',
        fields,
      }),
    ).toEqual({ kind: 'annotation-move', annotationId: 'ann-1' });

    // Second radio widget -> field hit with optionValue 'llc'
    expect(
      hitTestFillPage({
        pageIndex: 0,
        point: { x: 0.32, y: 0.615 },
        viewport,
        annotations,
        selectedAnnotationId: null,
        fields,
      }),
    ).toEqual({
      kind: 'field',
      fieldName: 'filing_status',
      optionValue: 'llc',
    });

    // Empty area -> null
    expect(
      hitTestFillPage({
        pageIndex: 0,
        point: { x: 0.9, y: 0.9 },
        viewport,
        annotations,
        selectedAnnotationId: null,
        fields,
      }),
    ).toBeNull();
  });
});
