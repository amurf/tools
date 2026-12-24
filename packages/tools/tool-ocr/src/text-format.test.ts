import { describe, expect, it } from 'vite-plus/test';
import {
  computeTextStats,
  deriveExportFilename,
  formatOcrPagesOutput,
  normalizeOcrText,
  parseOcrPageSelection,
} from './text-format.ts';

describe('normalizeOcrText', () => {
  it('normalizes CRLF/form-feeds, trims trailing whitespace, and preserves line breaks when unwrapParagraphs is false', () => {
    const raw = 'Invoice #4021   \r\nTotal: $142.50 \t\r\n\f\r\n\r\n\r\nPaid in full  \n';
    expect(normalizeOcrText(raw, { unwrapParagraphs: false })).toBe(
      'Invoice #4021\nTotal: $142.50\n\nPaid in full',
    );
  });

  it('unwraps soft line breaks into flowing paragraphs while preserving paragraph gaps, de-hyphenating, and keeping list items', () => {
    const raw = [
      'This receipt confirms your pay-',
      'ment was received in good',
      'standing.',
      '',
      '- Item one: $12.00',
      '- Item two: $30.00',
      '',
      'Second paragraph spans',
      'two wrapped lines.',
    ].join('\n');

    expect(normalizeOcrText(raw, { unwrapParagraphs: true })).toBe(
      [
        'This receipt confirms your payment was received in good standing.',
        '',
        '- Item one: $12.00',
        '- Item two: $30.00',
        '',
        'Second paragraph spans two wrapped lines.',
      ].join('\n'),
    );
  });

  it('keeps hyphenated compounds when the next line starts with an uppercase word or digit', () => {
    const raw = 'Account ID: US-\n2026-9910';
    expect(normalizeOcrText(raw, { unwrapParagraphs: true })).toBe('Account ID: US-2026-9910');
  });

  it('returns empty string for whitespace-only OCR output', () => {
    expect(normalizeOcrText('   \r\n\f\t  ', { unwrapParagraphs: false })).toBe('');
    expect(normalizeOcrText('   \r\n\f\t  ', { unwrapParagraphs: true })).toBe('');
  });
});

describe('formatOcrPagesOutput', () => {
  it('formats a single page cleanly without page headers', () => {
    const out = formatOcrPagesOutput(
      [{ pageNumber: 1, text: 'Line one\nLine two\n', confidence: 92 }],
      { unwrapParagraphs: true, format: 'txt' },
    );
    expect(out).toBe('Line one Line two');
  });

  it('adds crisp page dividers for multi-page .txt and Markdown headings for .md', () => {
    const pages = [
      { pageNumber: 1, text: 'First page\nbody', confidence: 90 },
      { pageNumber: 3, text: 'Third page\nbody', confidence: 88 },
    ];
    expect(formatOcrPagesOutput(pages, { unwrapParagraphs: true, format: 'txt' })).toBe(
      '--- Page 1 ---\nFirst page body\n\n--- Page 3 ---\nThird page body',
    );
    expect(formatOcrPagesOutput(pages, { unwrapParagraphs: true, format: 'md' })).toBe(
      '## Page 1\n\nFirst page body\n\n## Page 3\n\nThird page body',
    );
  });
});

describe('computeTextStats & deriveExportFilename', () => {
  it('computes word and character counts accurately', () => {
    expect(computeTextStats('')).toEqual({ words: 0, characters: 0 });
    expect(computeTextStats('Hello world\n123')).toEqual({ words: 3, characters: 15 });
  });

  it('derives clean .txt and .md export filenames', () => {
    expect(deriveExportFilename('receipt-scan.png', 'txt')).toBe('receipt-scan-ocr.txt');
    expect(deriveExportFilename('tax-letter.PDF', 'md')).toBe('tax-letter-ocr.md');
    expect(deriveExportFilename('', 'txt')).toBe('extracted-text.txt');
  });
});

describe('parseOcrPageSelection', () => {
  it('defaults blank input to all pages 1..N', () => {
    expect(parseOcrPageSelection('', 4)).toEqual({ ok: true, pages: [1, 2, 3, 4] });
    expect(parseOcrPageSelection('   ', 2)).toEqual({ ok: true, pages: [1, 2] });
  });

  it('parses individual pages and inclusive ranges in ascending deduplicated order', () => {
    expect(parseOcrPageSelection('3, 1-2, 2, 5-6', 6)).toEqual({
      ok: true,
      pages: [1, 2, 3, 5, 6],
    });
  });

  it('rejects out-of-bounds, reversed, or malformed ranges', () => {
    expect(parseOcrPageSelection('0', 5).ok).toBe(false);
    expect(parseOcrPageSelection('1-7', 5).ok).toBe(false);
    expect(parseOcrPageSelection('4-2', 5).ok).toBe(false);
    expect(parseOcrPageSelection('abc', 5).ok).toBe(false);
  });
});
