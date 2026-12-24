import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vite-plus/test';
import { findUnsupportedWinAnsiChars, isWinAnsiChar, normalizeWinAnsiText } from './winansi.ts';

describe('engine-pdf WinAnsi text normalization', () => {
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
  });

  it('deterministically normalizes whitespace, zero-width controls, arrows, math, and checkmarks', () => {
    const input = 'A\u200BB\tC\r\n10 \u2212 2 \u2264 9 \u2192 \u2713';
    expect(normalizeWinAnsiText(input)).toBe('AB C\n10 - 2 <= 9 -> X');
  });

  it('folds extended Latin diacritics and falls back deterministically for non-WinAnsi glyphs', () => {
    expect(normalizeWinAnsiText('Łódź český ğ')).toBe('Lódz ceský g');
    expect(normalizeWinAnsiText('Total 東京 🎉')).toBe('Total ?? ?');
    expect(normalizeWinAnsiText('Total 東京 🎉', { fallback: '' })).toBe('Total  ');
    expect(findUnsupportedWinAnsiChars('OK € 東京 🎉')).toEqual(['東', '京', '🎉']);
  });

  it('produces strings guaranteed to encode without error in @cantoo/pdf-lib StandardFonts.Helvetica', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const trickySamples = [
      'Invoice #42 — €1,250.00 • Café\u0301',
      'Status: ✓ Approved → Shipped (≤ 2 days)',
      'Zero\u200Bwidth\uFEFF & non\u202Fbreaking\u3000spaces',
      'Unicode: Łukasz, 日本語, 😀, 🇺🇸, \u0007control',
      'Windows-1252 extras: ‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ',
    ];

    for (const sample of trickySamples) {
      const normalized = normalizeWinAnsiText(sample);
      const singleLine = normalized.replace(/\n/g, ' ');
      expect(() => font.encodeText(singleLine)).not.toThrow();
    }
  });
});
