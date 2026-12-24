import { describe, expect, it } from 'vite-plus/test';
import { parsePageRange } from './page-range.ts';

describe('parsePageRange', () => {
  it('returns all pages for empty string or "All" (case-insensitive)', () => {
    expect(parsePageRange('', 5)).toEqual({ ok: true, pages: [1, 2, 3, 4, 5] });
    expect(parsePageRange('  all  ', 3)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(parsePageRange('All', 0)).toEqual({ ok: true, pages: [] });
  });

  it('parses individual pages, inclusive ranges, deduplicates, and sorts in document order', () => {
    expect(parsePageRange('1-3, 5, 2, 8-9', 10)).toEqual({
      ok: true,
      pages: [1, 2, 3, 5, 8, 9],
    });
    expect(parsePageRange('4', 4)).toEqual({ ok: true, pages: [4] });
  });

  it('rejects malformed tokens, reversed ranges, and out-of-bounds page numbers', () => {
    expect(parsePageRange('0-3', 5).ok).toBe(false);
    expect(parsePageRange('1-6', 5).ok).toBe(false);
    expect(parsePageRange('5-2', 5).ok).toBe(false);
    expect(parsePageRange('1, abc', 5).ok).toBe(false);
    expect(parsePageRange('1--3', 5).ok).toBe(false);
  });
});
