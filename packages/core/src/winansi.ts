export type NormalizeWinAnsiOptions = { readonly fallback?: string };

// 27 Windows-1252 printable characters mapped to 0x80..0x9F in PDF WinAnsiEncoding.
const WINANSI_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x017e, 0x0178,
]);
const ZERO_WIDTH = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]);
const CHAR_REPLACEMENTS = new Map<string, string>([
  ...Array.from(
    '\t\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000',
    (ch): [string, string] => [ch, ' '],
  ),
  ...Array.from('\u25cf\u25aa\u25ab\u25e6\u2023\u2043\u25b8\u25b9', (ch): [string, string] => [
    ch,
    '\u2022',
  ]),
  ...Array.from(
    'ŁLłlĐDđdØOøoĦHħhŦTŧtıi\u2010-\u2011-\u2012-\u2212-\u2044/\u2032\'\u2033"\u2248~\u2713X\u2714X\u2717X\u2718X'.matchAll(
      /([\s\S])([\s\S])/g,
    ),
    (m): [string, string] => [m[1] ?? '', m[2] ?? ''],
  ),
  ...Object.entries({
    '\u2190': '<-',
    '\u2192': '->',
    '\u2194': '<->',
    '\u2264': '<=',
    '\u2265': '>=',
    '\u2260': '!=',
    '\u2611': '[X]',
    '\u2610': '[ ]',
  }),
]);

const isWinAnsiCp = (cp: number): boolean =>
  cp === 0x0a || (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || WINANSI_EXTRA.has(cp);

export const isWinAnsiChar = (char: string): boolean => {
  const cp = char.codePointAt(0);
  return cp !== undefined && isWinAnsiCp(cp);
};

function foldWinAnsiChar(ch: string): string | null {
  const cp = ch.codePointAt(0);
  if (cp === undefined || ZERO_WIDTH.has(cp)) return '';
  if (isWinAnsiCp(cp)) return ch;
  const mapped = CHAR_REPLACEMENTS.get(ch);
  if (mapped !== undefined) return mapped;
  if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) return '';
  const stripped = ch.normalize('NFKD').replace(/\p{M}+/gu, '');
  if (stripped.length > 0 && Array.from(stripped).every(isWinAnsiChar)) return stripped;
  return null;
}

/**
 * Returns deduplicated glyphs that cannot be represented or losslessly folded into
 * PDF WinAnsiEncoding and will degrade to the fallback character (e.g. `?`).
 */
export const findUnsupportedWinAnsiChars = (input: string): string[] => [
  ...new Set(
    Array.from(input.normalize('NFC').replace(/\r\n?/g, '\n')).filter(
      (c) => foldWinAnsiChar(c) === null,
    ),
  ),
];

export function normalizeWinAnsiText(input: string, options: NormalizeWinAnsiOptions = {}): string {
  const safeFallback = Array.from(options.fallback ?? '?')
    .filter(isWinAnsiChar)
    .join('');
  const parts: string[] = [];
  for (const ch of input.normalize('NFC').replace(/\r\n?/g, '\n')) {
    const folded = foldWinAnsiChar(ch);
    if (folded !== null) {
      if (folded.length > 0) parts.push(folded);
    } else if (safeFallback.length > 0) {
      parts.push(safeFallback);
    }
  }
  return parts.join('');
}
