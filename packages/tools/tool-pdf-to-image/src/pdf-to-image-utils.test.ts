import { describe, expect, it } from 'vite-plus/test';
import {
  MOBILE_MAX_RENDER_PIXELS,
  computePageRenderDimensions,
  formatPageFilename,
  formatPageRange,
  formatZipFilename,
  parsePageRange,
  sanitizePdfStem,
} from './pdf-to-image-utils.ts';

describe('pdf-to-image pure utilities', () => {
  describe('parsePageRange & formatPageRange', () => {
    it('parses single pages, ranges, and duplicates into deduplicated sorted 1-based pages', () => {
      expect(parsePageRange('1-3, 5, 5', 10)).toEqual({
        ok: true,
        pages: [1, 2, 3, 5],
      });

      expect(parsePageRange(' 7, 2 - 4 , 1 , 3-5 ', 10)).toEqual({
        ok: true,
        pages: [1, 2, 3, 4, 5, 7],
      });

      expect(parsePageRange('4-4', 5)).toEqual({
        ok: true,
        pages: [4],
      });
    });

    it('treats empty or whitespace-only range input as an empty selection', () => {
      expect(parsePageRange('', 5)).toEqual({ ok: true, pages: [] });
      expect(parsePageRange('   ', 5)).toEqual({ ok: true, pages: [] });
    });

    it('rejects out-of-range, reversed, zero/negative, and malformed page ranges', () => {
      const zeroRes = parsePageRange('0', 5);
      expect(zeroRes.ok).toBe(false);

      const aboveMax = parsePageRange('1-6', 5);
      expect(aboveMax.ok).toBe(false);

      const reversed = parsePageRange('4-2', 5);
      expect(reversed.ok).toBe(false);

      const alpha = parsePageRange('1, foo, 3', 5);
      expect(alpha.ok).toBe(false);

      const trailingDash = parsePageRange('2-', 5);
      expect(trailingDash.ok).toBe(false);

      const leadingDash = parsePageRange('-3', 5);
      expect(leadingDash.ok).toBe(false);

      const doubleDash = parsePageRange('1--3', 5);
      expect(doubleDash.ok).toBe(false);

      const emptySegment = parsePageRange('1,,3', 5);
      expect(emptySegment.ok).toBe(false);

      const zeroTotal = parsePageRange('1', 0);
      expect(zeroTotal.ok).toBe(false);
    });

    it('formats sorted page numbers back into compact range notation', () => {
      expect(formatPageRange([])).toBe('');
      expect(formatPageRange([3])).toBe('3');
      expect(formatPageRange([1, 2, 3, 5, 7, 8])).toBe('1-3, 5, 7-8');
      expect(formatPageRange([5, 1, 2, 2, 3])).toBe('1-3, 5');
    });
  });

  describe('computePageRenderDimensions (DPI & mobile 16 MP clamp)', () => {
    it('computes exact pixel dimensions for US Letter (612×792 pt) at 150, 200, and 300 DPI on desktop', () => {
      const dpi150 = computePageRenderDimensions(612, 792, 0, 150, false);
      expect(dpi150).toMatchObject({
        width: 1275,
        height: 1650,
        wasClamped: false,
        effectiveDpi: 150,
      });

      const dpi200 = computePageRenderDimensions(612, 792, 0, 200, false);
      expect(dpi200).toMatchObject({
        width: 1700,
        height: 2200,
        wasClamped: false,
        effectiveDpi: 200,
      });

      const dpi300 = computePageRenderDimensions(612, 792, 0, 300, false);
      expect(dpi300).toMatchObject({
        width: 2550,
        height: 3300,
        wasClamped: false,
        effectiveDpi: 300,
      });
    });

    it('swaps visual dimensions for 90° and 270° rotated pages and preserves landscape pages', () => {
      const rotated90 = computePageRenderDimensions(612, 792, 90, 150, false);
      expect(rotated90.width).toBe(1650);
      expect(rotated90.height).toBe(1275);
      expect(rotated90.wasClamped).toBe(false);

      const rotated270 = computePageRenderDimensions(612, 792, 270, 300, false);
      expect(rotated270.width).toBe(3300);
      expect(rotated270.height).toBe(2550);

      const rotated180 = computePageRenderDimensions(612, 792, 180, 150, false);
      expect(rotated180.width).toBe(1275);
      expect(rotated180.height).toBe(1650);

      const landscape = computePageRenderDimensions(842, 595, 0, 200, false);
      expect(landscape.width).toBe(Math.round((842 * 200) / 72));
      expect(landscape.height).toBe(Math.round((595 * 200) / 72));
    });

    it('clamps oversized pages on mobile to <= 16 MP while preserving aspect ratio', () => {
      // Architectural/poster sheet: 1440×1440 pt (20×20 in) at 300 DPI => 6000×6000 = 36 MP
      const mobilePoster = computePageRenderDimensions(1440, 1440, 0, 300, true);
      expect(mobilePoster.wasClamped).toBe(true);
      expect(mobilePoster.width * mobilePoster.height).toBeLessThanOrEqual(
        MOBILE_MAX_RENDER_PIXELS,
      );
      expect(mobilePoster.width).toBe(mobilePoster.height);
      expect(mobilePoster.effectiveDpi).toBeLessThan(300);

      // Rotated oversized landscape poster (2400×1200 pt rotated 90° -> portrait 1200×2400 pt) at 300 DPI => 5000×10000 = 50 MP
      const mobileRotated = computePageRenderDimensions(2400, 1200, 90, 300, true);
      expect(mobileRotated.wasClamped).toBe(true);
      expect(mobileRotated.width * mobileRotated.height).toBeLessThanOrEqual(
        MOBILE_MAX_RENDER_PIXELS,
      );
      expect(mobileRotated.height).toBeGreaterThan(mobileRotated.width);
      // Aspect ratio ~1:2 preserved within 1%
      expect(mobileRotated.height / mobileRotated.width).toBeCloseTo(2, 1);

      // Desktop does NOT clamp the same 36 MP poster
      const desktopPoster = computePageRenderDimensions(1440, 1440, 0, 300, false);
      expect(desktopPoster.wasClamped).toBe(false);
      expect(desktopPoster.width).toBe(6000);
      expect(desktopPoster.height).toBe(6000);
    });
  });

  describe('deterministic zero-padded filename generation', () => {
    it('sanitizes PDF stems and strips .pdf case-insensitively', () => {
      expect(sanitizePdfStem('Payslip_2026.PDF')).toBe('Payslip_2026');
      expect(sanitizePdfStem('my/bad:file*name?.pdf')).toBe('my-bad-file-name');
      expect(sanitizePdfStem('   .pdf  ')).toBe('document');
      expect(sanitizePdfStem('')).toBe('document');
    });

    it('generates zero-padded page filenames with 2-digit minimum width and expands for 100+ pages', () => {
      expect(formatPageFilename('Boarding Pass.pdf', 1, 5, 'png')).toBe(
        'Boarding Pass-page-01.png',
      );
      expect(formatPageFilename('Boarding Pass.pdf', 5, 5, 'jpeg')).toBe(
        'Boarding Pass-page-05.jpg',
      );
      expect(formatPageFilename('report.pdf', 9, 12, 'webp')).toBe('report-page-09.webp');
      expect(formatPageFilename('book.pdf', 7, 120, 'png')).toBe('book-page-007.png');
      expect(formatPageFilename('book.pdf', 120, 120, 'png')).toBe('book-page-120.png');
    });

    it('generates deterministic ZIP filenames', () => {
      expect(formatZipFilename('Invoice-2026.pdf')).toBe('Invoice-2026-pages.zip');
      expect(formatZipFilename('..pdf')).toBe('document-pages.zip');
    });
  });
});
