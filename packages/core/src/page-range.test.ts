import { describe, expect, it } from 'vite-plus/test';
import { parsePageRange } from './page-range.ts';

describe('parsePageRange', () => {
  it('defaults blank or "all" input to all pages 1..N', () => {
    expect(parsePageRange('', 5)).toEqual({ ok: true, pages: [1, 2, 3, 4, 5] });
    expect(parsePageRange('  all  ', 3)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(parsePageRange('All', 0)).toEqual({ ok: true, pages: [] });
  });

  it('returns empty pages on blank input when emptyMeansAll is false', () => {
    expect(parsePageRange('', 5, { emptyMeansAll: false, allowAllKeyword: false })).toEqual({
      ok: true,
      pages: [],
    });
    expect(parsePageRange('   ', 5, { emptyMeansAll: false, allowAllKeyword: false })).toEqual({
      ok: true,
      pages: [],
    });
    expect(parsePageRange('all', 5, { emptyMeansAll: false, allowAllKeyword: false }).ok).toBe(
      false,
    );
  });

  it('parses individual pages and inclusive ranges in ascending deduplicated order', () => {
    expect(parsePageRange(' 7, 2 - 4 , 1 , 3-5 ', 10)).toEqual({
      ok: true,
      pages: [1, 2, 3, 4, 5, 7],
    });
    expect(parsePageRange('4-4', 5)).toEqual({ ok: true, pages: [4] });
  });

  it('rejects out-of-bounds, reversed, empty segments, and malformed tokens', () => {
    expect(parsePageRange('0', 5).ok).toBe(false);
    expect(parsePageRange('1-6', 5).ok).toBe(false);
    expect(parsePageRange('5-2', 5).ok).toBe(false);
    expect(parsePageRange('1, abc', 5).ok).toBe(false);
    expect(parsePageRange('1--3', 5).ok).toBe(false);
    expect(parsePageRange('2-', 5).ok).toBe(false);
    expect(parsePageRange('-3', 5).ok).toBe(false);
    expect(parsePageRange('1,,3', 5).ok).toBe(false);
    expect(parsePageRange('1', 0).ok).toBe(false);
  });
});
