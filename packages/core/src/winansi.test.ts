import { describe, expect, it } from 'vite-plus/test';
import { findUnsupportedWinAnsiChars, isWinAnsiChar, normalizeWinAnsiText } from './winansi.ts';

describe('core WinAnsi text validation and normalization', () => {
  it('preserves ASCII, Latin-1, and Windows-1252 characters verbatim', () => {
    const valid = 'Hello €120 — “Café” © 2026 • ½ × 3 = 1.5…\nLine 2';
    expect(normalizeWinAnsiText(valid)).toBe(valid);
    expect(findUnsupportedWinAnsiChars(valid)).toEqual([]);
    expect(isWinAnsiChar('€')).toBe(true);
    expect(isWinAnsiChar('é')).toBe(true);
    expect(isWinAnsiChar('🚀')).toBe(false);
  });

  it('normalizes NFD decomposed accents to WinAnsi NFC characters', () => {
    const nfd = 'Cafe\u0301 re\u0301sume\u0301 na\u0308ive';
    expect(normalizeWinAnsiText(nfd)).toBe('Café résumé näive');
    expect(findUnsupportedWinAnsiChars(nfd)).toEqual([]);
  });

  it('deterministically folds whitespace, controls, bullets, arrows, math, and checkmarks without warning', () => {
    const input = 'A\u200BB\tC\r\n● 10 \u2212 2 \u2264 9 \u2192 \u2713';
    expect(normalizeWinAnsiText(input)).toBe('AB C\n• 10 - 2 <= 9 -> X');
    expect(findUnsupportedWinAnsiChars(input)).toEqual([]);
  });

  it('folds extended Latin diacritics cleanly and warns only on lossy fallback glyphs', () => {
    expect(normalizeWinAnsiText('Łódź český ğ')).toBe('Lódz ceský g');
    expect(findUnsupportedWinAnsiChars('Łódź český ğ → ✓')).toEqual([]);
    expect(normalizeWinAnsiText('Total 東京 🎉')).toBe('Total ?? ?');
    expect(normalizeWinAnsiText('Total 東京 🎉', { fallback: '' })).toBe('Total  ');
    expect(findUnsupportedWinAnsiChars('OK € ₹ Łódź 東京 🎉')).toEqual(['₹', '東', '京', '🎉']);
  });
});
