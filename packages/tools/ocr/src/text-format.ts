import { parsePageRange, type PageRangeResult } from '@tools/core';

export interface OcrPageText {
  readonly pageNumber: number;
  readonly text: string;
  readonly confidence: number;
}

export interface NormalizeOcrTextOptions {
  readonly unwrapParagraphs: boolean;
}

export type OcrExportFormat = 'txt' | 'md';

export interface FormatOcrPagesOptions {
  readonly unwrapParagraphs: boolean;
  readonly format?: OcrExportFormat;
}

export interface TextStats {
  readonly words: number;
  readonly characters: number;
}

export type PageSelectionResult =
  | { readonly ok: true; readonly pages: readonly number[] }
  | { readonly ok: false; readonly error: string };

const LIST_LINE_RE = /^(?:[-*•▪▸]|\d+[.)]|[a-zA-Z][.)])\s+/;

function unwrapParagraphBlock(lines: readonly string[]): string {
  const out: string[] = [];
  let current = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (LIST_LINE_RE.test(line)) {
      if (current) {
        out.push(current);
        current = '';
      }
      out.push(line);
      continue;
    }

    if (!current) {
      current = line;
      continue;
    }

    if (current.endsWith('-') && !current.endsWith('--')) {
      const firstChar = line[0] ?? '';
      if (/^[a-z]$/.test(firstChar)) {
        // Soft line-wrap hyphenation (e.g. "pay-\nment" -> "payment")
        current = `${current.slice(0, -1)}${line}`;
      } else {
        // Compound or code hyphen (e.g. "US-\n2026" -> "US-2026")
        current = `${current}${line}`;
      }
    } else {
      current = `${current} ${line}`;
    }
  }

  if (current) {
    out.push(current);
  }
  return out.join('\n');
}

/**
 * Normalizes raw Tesseract UTF-8 output (line endings, form feeds, trailing whitespace)
 * and optionally unwraps soft line breaks inside paragraphs.
 */
export function normalizeOcrText(raw: string, options: NormalizeOcrTextOptions): string {
  const cleaned = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\f/g, '\n\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleaned) {
    return '';
  }

  if (!options.unwrapParagraphs) {
    return cleaned;
  }

  return cleaned
    .split(/\n{2,}/)
    .map((block) => unwrapParagraphBlock(block.split('\n')))
    .filter((block) => block.length > 0)
    .join('\n\n');
}

export function formatOcrPagesOutput(
  pages: readonly OcrPageText[],
  options: FormatOcrPagesOptions,
): string {
  const format = options.format ?? 'txt';
  if (pages.length === 0) return '';

  if (pages.length === 1) {
    const first = pages[0];
    return first
      ? normalizeOcrText(first.text, { unwrapParagraphs: options.unwrapParagraphs })
      : '';
  }

  const sections: string[] = [];
  for (const page of pages) {
    const body = normalizeOcrText(page.text, { unwrapParagraphs: options.unwrapParagraphs });
    const header =
      format === 'md' ? `## Page ${page.pageNumber}\n\n` : `--- Page ${page.pageNumber} ---\n`;
    sections.push(`${header}${body}`);
  }
  return sections.join('\n\n');
}

export function computeTextStats(text: string): TextStats {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  return {
    words,
    characters: text.length,
  };
}

export function deriveExportFilename(sourceName: string, ext: OcrExportFormat): string {
  const stem = sourceName
    .trim()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!stem) {
    return `extracted-text.${ext}`;
  }
  return `${stem}-ocr.${ext}`;
}

export function parseOcrPageSelection(input: string, totalPages: number): PageRangeResult {
  return parsePageRange(input, totalPages, { emptyMeansAll: true, allowAllKeyword: true });
}
