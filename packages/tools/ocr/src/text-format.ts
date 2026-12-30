import { parsePageRange, sanitizeFileStem, type PageRangeResult } from '@tools/core';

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
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (LIST_LINE_RE.test(line)) {
      if (current) {
        out.push(current);
        current = '';
      }
      out.push(line);
      continue;
    }
    if (!current) current = line;
    else if (current.endsWith('-') && !current.endsWith('--')) {
      current = /^[a-z]/.test(line) ? `${current.slice(0, -1)}${line}` : `${current}${line}`;
    } else {
      current = `${current} ${line}`;
    }
  }
  if (current) out.push(current);
  return out.join('\n');
}

export function normalizeOcrText(raw: string, options: NormalizeOcrTextOptions): string {
  const cleaned = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\f/g, '\n\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned || !options.unwrapParagraphs) return cleaned;
  return cleaned
    .split(/\n{2,}/)
    .map((block) => unwrapParagraphBlock(block.split('\n')))
    .filter(Boolean)
    .join('\n\n');
}

export function formatOcrPagesOutput(
  pages: readonly OcrPageText[],
  options: FormatOcrPagesOptions,
): string {
  if (pages.length === 0) return '';
  const opts = { unwrapParagraphs: options.unwrapParagraphs };
  if (pages.length === 1) return pages[0] ? normalizeOcrText(pages[0].text, opts) : '';
  const format = options.format ?? 'txt';
  return pages
    .map((p) => {
      const header =
        format === 'md' ? `## Page ${p.pageNumber}\n\n` : `--- Page ${p.pageNumber} ---\n`;
      return `${header}${normalizeOcrText(p.text, opts)}`;
    })
    .join('\n\n');
}

export function computeTextStats(text: string): TextStats {
  const trimmed = text.trim();
  return { words: trimmed ? trimmed.split(/\s+/).length : 0, characters: text.length };
}

export function deriveExportFilename(sourceName: string, ext: OcrExportFormat): string {
  const stem = sanitizeFileStem(sourceName.trim(), '');
  return stem ? `${stem}-ocr.${ext}` : `extracted-text.${ext}`;
}

export const parseOcrPageSelection = (input: string, totalPages: number): PageRangeResult =>
  parsePageRange(input, totalPages, { emptyMeansAll: true, allowAllKeyword: true });
