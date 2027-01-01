import { moveOverlayRect } from '@tools/core';
import { describe, expect, it } from 'vite-plus/test';
import type { AcroFormFieldDescriptor } from './fill-engine.ts';
import {
  buildFilledFilename,
  createClickAnnotationRect,
  FILL_OVERLAY_BOUNDS,
  hitTestAcroFormFields,
} from './fill-state.ts';

describe('fill-state geometry, AcroForm hit-testing, and filename helpers', () => {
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

  it('hit-tests AcroForm widgets on the current page and returns radio optionValue', () => {
    const viewport = { width: 600, height: 800 };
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
      hitTestAcroFormFields({
        pageIndex: 0,
        point: { x: 0.32, y: 0.615 },
        viewport,
        fields,
      }),
    ).toEqual({
      fieldName: 'filing_status',
      optionValue: 'llc',
    });

    // Wrong page -> null
    expect(
      hitTestAcroFormFields({
        pageIndex: 1,
        point: { x: 0.32, y: 0.615 },
        viewport,
        fields,
      }),
    ).toBeNull();

    // Empty area -> null
    expect(
      hitTestAcroFormFields({
        pageIndex: 0,
        point: { x: 0.9, y: 0.9 },
        viewport,
        fields,
      }),
    ).toBeNull();
  });
});
