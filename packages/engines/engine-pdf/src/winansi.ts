export interface NormalizeWinAnsiOptions {
  /** Replacement string for characters that cannot be represented in WinAnsi. Defaults to `'?'`. */
  readonly fallback?: string;
}

// The 27 Windows-1252 printable characters mapped to byte range 0x80..0x9F in PDF WinAnsiEncoding.
const WINANSI_EXTRA_CODEPOINTS = new Set<number>([
  0x20ac, // €
  0x201a, // ‚
  0x0192, // ƒ
  0x201e, // „
  0x2026, // …
  0x2020, // †
  0x2021, // ‡
  0x02c6, // ˆ
  0x2030, // ‰
  0x0160, // Š
  0x2039, // ‹
  0x0152, // Œ
  0x017d, // Ž
  0x2018, // ‘
  0x2019, // ’
  0x201c, // “
  0x201d, // ”
  0x2022, // •
  0x2013, // –
  0x2014, // —
  0x02dc, // ˜
  0x2122, // ™
  0x0161, // š
  0x203a, // ›
  0x0153, // œ
  0x017e, // ž
  0x0178, // Ÿ
]);

const ZERO_WIDTH_CODEPOINTS = new Set<number>([
  0x200b, // ZERO WIDTH SPACE
  0x200c, // ZERO WIDTH NON-JOINER
  0x200d, // ZERO WIDTH JOINER
  0x2060, // WORD JOINER
  0xfeff, // BOM / ZERO WIDTH NO-BREAK SPACE
]);

const DETERMINISTIC_REPLACEMENTS: Readonly<Record<string, string>> = {
  '\t': ' ',
  '\u2000': ' ',
  '\u2001': ' ',
  '\u2002': ' ',
  '\u2003': ' ',
  '\u2004': ' ',
  '\u2005': ' ',
  '\u2006': ' ',
  '\u2007': ' ',
  '\u2008': ' ',
  '\u2009': ' ',
  '\u200a': ' ',
  '\u202f': ' ',
  '\u205f': ' ',
  '\u3000': ' ',
  '\u2010': '-',
  '\u2011': '-',
  '\u2012': '-',
  '\u2212': '-',
  '\u2044': '/',
  '\u2032': "'",
  '\u2033': '"',
  '\u2190': '<-',
  '\u2192': '->',
  '\u2194': '<->',
  '\u2264': '<=',
  '\u2265': '>=',
  '\u2260': '!=',
  '\u2248': '~',
  '\u2713': 'X',
  '\u2714': 'X',
  '\u2611': '[X]',
  '\u2610': '[ ]',
  '\u2717': 'X',
  '\u2718': 'X',
  // Extended Latin letters whose NFKD decomposition does not yield an ASCII base
  Ł: 'L',
  ł: 'l',
  Đ: 'D',
  đ: 'd',
  Ø: 'O',
  ø: 'o',
  Ħ: 'H',
  ħ: 'h',
  Ŧ: 'T',
  ŧ: 't',
  ı: 'i',
};

function isWinAnsiCodePoint(codePoint: number): boolean {
  if (codePoint === 0x0a) return true; // newline (caller splits lines for drawText)
  if (codePoint >= 0x20 && codePoint <= 0x7e) return true;
  if (codePoint >= 0xa0 && codePoint <= 0xff) return true;
  return WINANSI_EXTRA_CODEPOINTS.has(codePoint);
}

/**
 * Returns true if the given single character (code point) is natively encodable in PDF WinAnsi.
 */
export function isWinAnsiChar(char: string): boolean {
  const codePoint = char.codePointAt(0);
  if (codePoint === undefined) return false;
  return isWinAnsiCodePoint(codePoint);
}

/**
 * Returns the distinct characters (in order of appearance) from `input` that cannot be
 * encoded directly in PDF WinAnsi after NFC normalization.
 */
export function findUnsupportedWinAnsiChars(input: string): string[] {
  const normalized = input.normalize('NFC').replace(/\r\n?/g, '\n');
  const seen = new Set<string>();
  const unsupported: string[] = [];
  for (const char of normalized) {
    if (!isWinAnsiChar(char) && !seen.has(char)) {
      seen.add(char);
      unsupported.push(char);
    }
  }
  return unsupported;
}

function filterWinAnsiChars(text: string): string {
  let out = '';
  for (const ch of text) {
    if (isWinAnsiChar(ch)) {
      out += ch;
    }
  }
  return out;
}

function areAllWinAnsiChars(text: string): boolean {
  for (const ch of text) {
    if (!isWinAnsiChar(ch)) return false;
  }
  return true;
}

/**
 * Deterministically normalizes arbitrary Unicode text into a string guaranteed to encode cleanly
 * with PDF standard 14 WinAnsi fonts (Helvetica, Times-Roman, Courier) without throwing.
 */
export function normalizeWinAnsiText(input: string, options: NormalizeWinAnsiOptions = {}): string {
  const fallback = options.fallback ?? '?';
  const safeFallback = filterWinAnsiChars(fallback);
  const normalized = input.normalize('NFC').replace(/\r\n?/g, '\n');
  const parts: string[] = [];

  for (const char of normalized) {
    const cp = char.codePointAt(0);
    if (cp === undefined) continue;

    if (ZERO_WIDTH_CODEPOINTS.has(cp)) {
      continue;
    }

    if (isWinAnsiCodePoint(cp)) {
      parts.push(char);
      continue;
    }

    const mapped = DETERMINISTIC_REPLACEMENTS[char];
    if (mapped !== undefined) {
      parts.push(mapped);
      continue;
    }

    // Strip non-printable C0/C1 control characters instead of emitting '?'
    if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) {
      continue;
    }

    // Attempt NFKD decomposition + combining-mark stripping for extended Latin (e.g. č -> c, ğ -> g)
    const stripped = char.normalize('NFKD').replace(/\p{M}+/gu, '');
    if (stripped.length > 0 && areAllWinAnsiChars(stripped)) {
      parts.push(stripped);
      continue;
    }

    if (safeFallback.length > 0) {
      parts.push(safeFallback);
    }
  }

  return parts.join('');
}
