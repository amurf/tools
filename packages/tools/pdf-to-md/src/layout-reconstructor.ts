export interface PdfTextSpan {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fontSize: number;
  readonly fontName: string;
  readonly fontFamily?: string;
  readonly hasEOL?: boolean;
}

export interface ExtractedPdfPage {
  readonly pageNumber: number;
  readonly width: number;
  readonly height: number;
  readonly spans: readonly PdfTextSpan[];
}

export interface ReconstructOptions {
  readonly stripHeadersFooters?: boolean;
  readonly detectTables?: boolean;
  readonly includePageSeparators?: boolean;
  readonly includeFrontmatter?: boolean;
  readonly documentTitle?: string;
}

export type InlineRunKind = 'text' | 'bold' | 'italic' | 'boldItalic' | 'code';

export interface MarkdownInlineRun {
  readonly kind: InlineRunKind;
  readonly text: string;
}

export type MarkdownPreviewBlock =
  | { readonly kind: 'heading'; readonly level: 1 | 2 | 3; readonly text: string }
  | { readonly kind: 'paragraph'; readonly runs: readonly MarkdownInlineRun[] }
  | {
      readonly kind: 'list';
      readonly ordered: boolean;
      readonly items: readonly {
        readonly indent: number;
        readonly runs: readonly MarkdownInlineRun[];
      }[];
    }
  | {
      readonly kind: 'table';
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
    }
  | { readonly kind: 'code'; readonly content: string }
  | { readonly kind: 'hr' };

export interface ReconstructStats {
  readonly pagesProcessed: number;
  readonly headingCount: number;
  readonly tableCount: number;
  readonly codeBlockCount: number;
  readonly listItemCount: number;
  readonly strippedHeaderFooterLines: number;
  readonly characters: number;
  readonly words: number;
  readonly estimatedTokens: number;
}

export interface ReconstructResult {
  readonly markdown: string;
  readonly blocks: readonly MarkdownPreviewBlock[];
  readonly stats: ReconstructStats;
}

interface PositionedLine {
  readonly y: number;
  readonly xMin: number;
  readonly xMax: number;
  readonly fontSize: number;
  readonly isAllBold: boolean;
  readonly isMonospaceLine: boolean;
  readonly spans: readonly PdfTextSpan[];
  readonly plainText: string;
}

const BOLD_RE = /(?:bold|black|heavy|semibold|demibold|extrabold|ultrabold)/i;
const ITALIC_RE = /(?:italic|oblique|slanted|cursiv)/i;
const MONOSPACE_RE =
  /(?:courier|consolas|menlo|monaco|mono|fira\s?code|jetbrains|inconsolata|source\s?code|lucida\s?console|fixed|typewriter|cmtt)/i;

function isBoldSpan(span: PdfTextSpan): boolean {
  return BOLD_RE.test(span.fontName) || BOLD_RE.test(span.fontFamily ?? '');
}

function isItalicSpan(span: PdfTextSpan): boolean {
  return ITALIC_RE.test(span.fontName) || ITALIC_RE.test(span.fontFamily ?? '');
}

function isMonospaceSpan(span: PdfTextSpan): boolean {
  return MONOSPACE_RE.test(span.fontName) || MONOSPACE_RE.test(span.fontFamily ?? '');
}

function classifySpanKind(span: PdfTextSpan): InlineRunKind {
  if (isMonospaceSpan(span)) return 'code';
  const bold = isBoldSpan(span);
  const italic = isItalicSpan(span);
  if (bold && italic) return 'boldItalic';
  if (bold) return 'bold';
  if (italic) return 'italic';
  return 'text';
}

function buildLineInlineRuns(spans: readonly PdfTextSpan[], fontSize: number): MarkdownInlineRun[] {
  const runs: { kind: InlineRunKind; text: string }[] = [];
  let prevEnd: number | null = null;
  let lastChar = '';

  const pushRun = (kind: InlineRunKind, text: string): void => {
    if (!text) return;
    const prev = runs.at(-1);
    if (prev?.kind === kind) {
      prev.text += text;
    } else {
      runs.push({ kind, text });
    }
    lastChar = text.slice(-1);
  };

  for (const s of spans) {
    if (s.str.length === 0) continue;
    const kind = classifySpanKind(s);
    if (prevEnd !== null) {
      const gap = s.x - prevEnd;
      const needsSpace =
        gap > Math.max(1.2, 0.18 * fontSize) && !/\s/.test(lastChar) && !/^\s/.test(s.str);
      if (needsSpace) {
        const prevKind = runs.at(-1)?.kind;
        pushRun(prevKind === kind ? kind : 'text', ' ');
      }
    }
    pushRun(kind, s.str);
    prevEnd = s.x + s.width;
  }

  return normalizeInlineRuns(runs);
}

function normalizeInlineRuns(runs: readonly MarkdownInlineRun[]): MarkdownInlineRun[] {
  const out: { kind: InlineRunKind; text: string }[] = [];
  const push = (kind: InlineRunKind, text: string): void => {
    if (!text) return;
    const prev = out.at(-1);
    if (prev?.kind === kind) {
      prev.text += text;
    } else {
      out.push({ kind, text });
    }
  };

  for (const run of runs) {
    if (run.kind === 'text') {
      push('text', run.text);
      continue;
    }
    const leadMatch = /^(\s+)/.exec(run.text);
    const trailMatch = /(\s+)$/.exec(run.text);
    const lead = leadMatch?.[1] ?? '';
    const trail = trailMatch?.[1] ?? '';
    const core = run.text.trim();
    if (!core) {
      push('text', run.text);
      continue;
    }
    if (lead) push('text', lead);
    push(run.kind, core);
    if (trail) push('text', trail);
  }

  // Trim outer edges cleanly
  while (out.length > 0 && out[0]?.kind === 'text') {
    const trimmedStart = out[0].text.replace(/^\s+/, '');
    if (trimmedStart) {
      out[0] = { kind: 'text', text: trimmedStart };
      break;
    }
    out.shift();
  }
  while (out.length > 0 && out.at(-1)?.kind === 'text') {
    const last = out.at(-1);
    if (!last) break;
    const trimmedEnd = last.text.replace(/\s+$/, '');
    if (trimmedEnd) {
      out[out.length - 1] = { kind: 'text', text: trimmedEnd };
      break;
    }
    out.pop();
  }

  return out;
}

function formatInlineRunMarkdown(run: MarkdownInlineRun): string {
  switch (run.kind) {
    case 'text':
      return run.text;
    case 'bold':
      return `**${run.text}**`;
    case 'italic':
      return `*${run.text}*`;
    case 'boldItalic':
      return `***${run.text}***`;
    case 'code': {
      if (run.text.includes('`')) {
        return `\`\` ${run.text} \`\``;
      }
      return `\`${run.text}\``;
    }
    default:
      return run.text;
  }
}

function formatRunsToMarkdown(runs: readonly MarkdownInlineRun[]): string {
  return runs.map(formatInlineRunMarkdown).join('');
}

function mergeRunsAcrossLineBreak(
  existing: readonly MarkdownInlineRun[],
  next: readonly MarkdownInlineRun[],
): MarkdownInlineRun[] {
  if (existing.length === 0) return [...next];
  if (next.length === 0) return [...existing];

  const prevLast = existing.at(-1);
  const nextFirst = next[0];

  if (prevLast && nextFirst) {
    // Check for end-of-line hyphenation on word characters (not preceded by space)
    const softHyphenMatch = /[A-Za-z](-|\u00AD)$/.exec(prevLast.text);
    if (softHyphenMatch) {
      const nextStartsLower = /^[a-z]/.test(nextFirst.text);
      const nextStartsUpper = /^[A-Z]/.test(nextFirst.text);
      if (nextStartsLower) {
        const trimmedPrev: MarkdownInlineRun = {
          kind: prevLast.kind,
          text: prevLast.text.slice(0, -1),
        };
        const head = existing.slice(0, -1);
        if (trimmedPrev.text.length > 0) {
          head.push(trimmedPrev);
        }
        return normalizeInlineRuns([...head, ...next]);
      }
      if (nextStartsUpper) {
        return normalizeInlineRuns([...existing, ...next]);
      }
    }
  }

  return normalizeInlineRuns([...existing, { kind: 'text', text: ' ' }, ...next]);
}

interface ParsedListPrefix {
  readonly ordered: boolean;
  readonly prefixLength: number;
}

const BULLET_LIST_RE = /^([•◦▪▫‣⁃–—\-*+])\s+\S/;
const ORDERED_LIST_RE = /^(?:(\d+)[.)]|([a-zA-Z])\)|\((\d+)\))\s+\S/;

function detectListPrefix(plainText: string): ParsedListPrefix | null {
  const bulletMatch = /^([•◦▪▫‣⁃–—\-*+]\s+)/.exec(plainText);
  if (bulletMatch && BULLET_LIST_RE.test(plainText)) {
    return { ordered: false, prefixLength: bulletMatch[1]?.length ?? 0 };
  }
  const orderedMatch = /^((?:\d+[.)]|[a-zA-Z]\)|\(\d+\))\s+)/.exec(plainText);
  if (orderedMatch && ORDERED_LIST_RE.test(plainText)) {
    return { ordered: true, prefixLength: orderedMatch[1]?.length ?? 0 };
  }
  return null;
}

function stripLeadingCharsFromRuns(
  runs: readonly MarkdownInlineRun[],
  charCount: number,
): MarkdownInlineRun[] {
  let remaining = charCount;
  const out: MarkdownInlineRun[] = [];
  for (const run of runs) {
    if (remaining <= 0) {
      out.push(run);
      continue;
    }
    if (run.text.length <= remaining) {
      remaining -= run.text.length;
      continue;
    }
    out.push({ kind: run.kind, text: run.text.slice(remaining) });
    remaining = 0;
  }
  return normalizeInlineRuns(out);
}

function formatCodeBlockLines(lines: readonly PositionedLine[]): string {
  const minX = Math.min(...lines.map((line) => line.xMin));
  const avgCharWidth = Math.max(4, (lines[0]?.fontSize ?? 10) * 0.6);
  return lines
    .map((line) => {
      const indentSpaces = Math.max(0, Math.round((line.xMin - minX) / avgCharWidth));
      return `${' '.repeat(indentSpaces)}${line.plainText}`;
    })
    .join('\n');
}

function roundHalfPt(size: number): number {
  return Math.round(size * 2) / 2;
}

function joinLinePlainText(spans: readonly PdfTextSpan[], fontSize: number): string {
  if (spans.length === 0) return '';
  let out = '';
  let prevEnd: number | null = null;
  for (const s of spans) {
    if (s.str.length === 0) continue;
    if (prevEnd !== null) {
      const gap = s.x - prevEnd;
      const needsSpace =
        gap > Math.max(1.2, 0.18 * fontSize) && !/\s$/.test(out) && !/^\s/.test(s.str);
      if (needsSpace) {
        out += ' ';
      }
    }
    out += s.str;
    prevEnd = s.x + s.width;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function sortCopy<T>(items: readonly T[], compare: (a: T, b: T) => number): T[] {
  const copy = [...items];
  copy.sort(compare);
  return copy;
}

function groupSpansIntoLines(spans: readonly PdfTextSpan[]): PositionedLine[] {
  const nonEmpty = spans.filter((s) => s.str.trim().length > 0);
  if (nonEmpty.length === 0) return [];

  const sorted = sortCopy(nonEmpty, (a, b) => b.y - a.y || a.x - b.x);
  const clusters: { y: number; minFont: number; spans: PdfTextSpan[] }[] = [];

  for (const s of sorted) {
    const spanSize = s.fontSize > 0 ? s.fontSize : 11;
    const tol = Math.max(2, 0.45 * Math.min(spanSize, clusters.at(-1)?.minFont ?? 11));
    let matched: { y: number; minFont: number; spans: PdfTextSpan[] } | undefined;
    for (let i = clusters.length - 1; i >= 0; i--) {
      const candidate = clusters[i];
      if (!candidate) continue;
      if (Math.abs(candidate.y - s.y) <= tol) {
        matched = candidate;
        break;
      }
      if (candidate.y - s.y > tol * 2) {
        break;
      }
    }
    if (matched) {
      matched.spans.push(s);
      matched.minFont = Math.min(matched.minFont, spanSize);
    } else {
      clusters.push({ y: s.y, minFont: spanSize, spans: [s] });
    }
  }

  const lines = clusters
    .map((cluster) => {
      const ordered = sortCopy(cluster.spans, (a, b) => a.x - b.x);
      let charWeightedSize = 0;
      let totalChars = 0;
      let boldChars = 0;
      let monoChars = 0;
      let xMin = Number.POSITIVE_INFINITY;
      let xMax = Number.NEGATIVE_INFINITY;

      for (const s of ordered) {
        const len = s.str.trim().length;
        const size = s.fontSize > 0 ? s.fontSize : 11;
        charWeightedSize += size * len;
        totalChars += len;
        if (isBoldSpan(s)) boldChars += len;
        if (isMonospaceSpan(s)) monoChars += len;
        xMin = Math.min(xMin, s.x);
        xMax = Math.max(xMax, s.x + s.width);
      }

      const avgFontSize = totalChars > 0 ? charWeightedSize / totalChars : 11;
      return {
        y: cluster.y,
        xMin,
        xMax,
        fontSize: avgFontSize,
        isAllBold: totalChars > 0 && boldChars / totalChars >= 0.85,
        isMonospaceLine: totalChars > 0 && monoChars / totalChars >= 0.8,
        spans: ordered,
        plainText: joinLinePlainText(ordered, avgFontSize),
      };
    })
    .filter((line) => line.plainText.length > 0);
  return sortCopy(lines, (a, b) => b.y - a.y || a.xMin - b.xMin);
}

function inferBodyFontSize(allLines: readonly PositionedLine[]): number {
  const histogram = new Map<number, number>();
  for (const line of allLines) {
    const bucket = roundHalfPt(line.fontSize);
    const weight = line.plainText.replace(/\s+/g, '').length;
    histogram.set(bucket, (histogram.get(bucket) ?? 0) + weight);
  }
  let bestSize = 11;
  let bestWeight = -1;
  for (const [size, weight] of histogram.entries()) {
    if (weight > bestWeight || (weight === bestWeight && size < bestSize)) {
      bestWeight = weight;
      bestSize = size;
    }
  }
  return bestSize;
}

function buildHeadingSizeMap(
  allLines: readonly PositionedLine[],
  bodySize: number,
): Map<number, 1 | 2 | 3> {
  const threshold = bodySize * 1.15;
  const distinctLarger = new Set<number>();
  for (const line of allLines) {
    const rounded = roundHalfPt(line.fontSize);
    if (rounded >= threshold && line.plainText.length <= 180) {
      distinctLarger.add(rounded);
    }
  }
  const sorted = sortCopy(Array.from(distinctLarger), (a, b) => b - a);
  const map = new Map<number, 1 | 2 | 3>();
  sorted.forEach((size, index) => {
    if (index === 0) {
      map.set(size, 1);
    } else if (index === 1) {
      map.set(size, 2);
    } else {
      map.set(size, 3);
    }
  });
  return map;
}

function detectHeadingLevel(
  line: PositionedLine,
  bodySize: number,
  headingMap: ReadonlyMap<number, 1 | 2 | 3>,
): 1 | 2 | 3 | null {
  if (line.isMonospaceLine || line.plainText.length > 180) {
    return null;
  }
  const rounded = roundHalfPt(line.fontSize);
  const mapped = headingMap.get(rounded);
  if (mapped) return mapped;

  if (
    line.isAllBold &&
    line.fontSize >= bodySize * 1.05 &&
    line.plainText.length <= 120 &&
    !/[.,;:]$/.test(line.plainText)
  ) {
    return 3;
  }
  return null;
}

interface TableCellSegment {
  readonly xStart: number;
  readonly xEnd: number;
  readonly text: string;
}

function splitLineIntoCells(line: PositionedLine): TableCellSegment[] {
  if (line.spans.length === 0) return [];
  const gapThreshold = Math.max(12, line.fontSize * 1.6);
  const groups: PdfTextSpan[][] = [];
  let current: PdfTextSpan[] = [];
  let prevEnd: number | null = null;

  for (const s of line.spans) {
    if (prevEnd !== null && s.x - prevEnd >= gapThreshold && current.length > 0) {
      groups.push(current);
      current = [s];
    } else {
      current.push(s);
    }
    prevEnd = Math.max(prevEnd ?? s.x + s.width, s.x + s.width);
  }
  if (current.length > 0) {
    groups.push(current);
  }

  return groups
    .map((group) => {
      const first = group[0];
      const last = group.at(-1);
      return {
        xStart: first?.x ?? 0,
        xEnd: last ? last.x + last.width : 0,
        text: joinLinePlainText(group, line.fontSize),
      };
    })
    .filter((cell) => cell.text.length > 0);
}

interface DetectedTable {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly rowCount: number;
}

function tryDetectTableAt(
  lines: readonly PositionedLine[],
  startIndex: number,
  bodySize: number,
): DetectedTable | null {
  const firstLine = lines[startIndex];
  if (!firstLine || firstLine.isMonospaceLine) return null;
  const firstCells = splitLineIntoCells(firstLine);
  if (firstCells.length < 2) return null;

  const candidateRows: TableCellSegment[][] = [firstCells];
  let prevY = firstLine.y;

  for (let i = startIndex + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.isMonospaceLine) break;
    if (prevY - line.y > bodySize * 2.6) break;
    const cells = splitLineIntoCells(line);
    if (cells.length < 2) break;
    candidateRows.push(cells);
    prevY = line.y;
  }

  if (candidateRows.length < 2) return null;

  // Cluster cell xStart anchors across rows
  const anchorTolerance = Math.max(16, bodySize * 1.6);
  const clusters: { sum: number; count: number; mean: number }[] = [];

  for (const row of candidateRows) {
    for (const cell of row) {
      let bestCluster: { sum: number; count: number; mean: number } | undefined;
      let bestDist = Number.POSITIVE_INFINITY;
      for (const c of clusters) {
        const dist = Math.abs(c.mean - cell.xStart);
        if (dist <= anchorTolerance && dist < bestDist) {
          bestDist = dist;
          bestCluster = c;
        }
      }
      if (bestCluster) {
        bestCluster.sum += cell.xStart;
        bestCluster.count += 1;
        bestCluster.mean = bestCluster.sum / bestCluster.count;
      } else {
        clusters.push({ sum: cell.xStart, count: 1, mean: cell.xStart });
      }
    }
  }

  const repeatedClusters = sortCopy(
    clusters.filter((c) => c.count >= 2),
    (a, b) => a.mean - b.mean,
  );

  if (repeatedClusters.length < 2) return null;
  const colCount = repeatedClusters.length;

  const matrix: string[][] = [];
  for (const row of candidateRows) {
    const slots = Array.from({ length: colCount }, () => '');
    for (const cell of row) {
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let c = 0; c < colCount; c++) {
        const anchor = repeatedClusters[c]?.mean ?? 0;
        const dist = Math.abs(anchor - cell.xStart);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = c;
        }
      }
      slots[bestIdx] = slots[bestIdx] ? `${slots[bestIdx]} ${cell.text}` : cell.text;
    }
    matrix.push(slots);
  }

  const [headers, ...rows] = matrix;
  if (!headers || rows.length === 0) return null;
  return { headers, rows, rowCount: candidateRows.length };
}

function escapeGfmCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function formatGfmTable(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const headerLine = `| ${headers.map(escapeGfmCell).join(' | ')} |`;
  const sepLine = `| ${headers.map(() => '---').join(' | ')} |`;
  const bodyLines = rows.map((row) => `| ${row.map(escapeGfmCell).join(' | ')} |`);
  return [headerLine, sepLine, ...bodyLines].join('\n');
}
const PAGE_NUMBER_LINE_RE =
  /^(?:(?:page|p\.?|pg\.?)\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?$|^[-–—]\s*\d+\s*[-–—]$/i;

function normalizeHeaderFooterKey(text: string): string {
  return text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
}

function isInHeaderBand(line: PositionedLine, pageHeight: number, lineIndex: number): boolean {
  if (pageHeight > 0 && line.y >= pageHeight * 0.88) return true;
  return lineIndex === 0 && pageHeight > 0 && line.y >= pageHeight * 0.84;
}

function isInFooterBand(
  line: PositionedLine,
  pageHeight: number,
  lineIndex: number,
  totalLines: number,
): boolean {
  if (pageHeight > 0 && line.y <= pageHeight * 0.12) return true;
  return lineIndex === totalLines - 1 && pageHeight > 0 && line.y <= pageHeight * 0.16;
}

function stripRepeatingHeadersAndFooters(
  pages: readonly ExtractedPdfPage[],
  pageLines: readonly (readonly PositionedLine[])[],
): { readonly pages: PositionedLine[][]; readonly strippedCount: number } {
  const headerCounts = new Map<string, Set<number>>();
  const footerCounts = new Map<string, Set<number>>();

  for (let pIdx = 0; pIdx < pageLines.length; pIdx++) {
    const lines = pageLines[pIdx];
    const pageHeight = pages[pIdx]?.height ?? 792;
    if (!lines) continue;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      if (isInHeaderBand(line, pageHeight, i)) {
        const key = normalizeHeaderFooterKey(line.plainText);
        if (key) {
          const set = headerCounts.get(key) ?? new Set<number>();
          set.add(pIdx);
          headerCounts.set(key, set);
        }
      }
      if (isInFooterBand(line, pageHeight, i, lines.length)) {
        const key = normalizeHeaderFooterKey(line.plainText);
        if (key) {
          const set = footerCounts.get(key) ?? new Set<number>();
          set.add(pIdx);
          footerCounts.set(key, set);
        }
      }
    }
  }

  const minPagesForRepeat = pages.length >= 3 ? Math.max(2, Math.ceil(pages.length * 0.4)) : 2;
  const repeatingHeaders = new Set<string>();
  for (const [key, pageSet] of headerCounts.entries()) {
    if (pageSet.size >= minPagesForRepeat) {
      repeatingHeaders.add(key);
    }
  }
  const repeatingFooters = new Set<string>();
  for (const [key, pageSet] of footerCounts.entries()) {
    if (pageSet.size >= minPagesForRepeat) {
      repeatingFooters.add(key);
    }
  }

  let strippedCount = 0;
  const filteredPages = pageLines.map((lines, pIdx) => {
    const pageHeight = pages[pIdx]?.height ?? 792;
    return lines.filter((line, i) => {
      const inHeader = isInHeaderBand(line, pageHeight, i);
      const inFooter = isInFooterBand(line, pageHeight, i, lines.length);
      if (!inHeader && !inFooter) return true;

      if (PAGE_NUMBER_LINE_RE.test(line.plainText.trim())) {
        strippedCount += 1;
        return false;
      }
      const key = normalizeHeaderFooterKey(line.plainText);
      if ((inHeader && repeatingHeaders.has(key)) || (inFooter && repeatingFooters.has(key))) {
        strippedCount += 1;
        return false;
      }
      return true;
    });
  });

  return { pages: filteredPages, strippedCount };
}

function splitPageIntoReadingRegions(
  lines: readonly PositionedLine[],
  pageWidth: number,
): PositionedLine[][] {
  if (lines.length < 4) return [lines.slice()];
  const spans = lines.flatMap((line) => line.spans);
  if (spans.length < 6) return [lines.slice()];

  const effectiveWidth =
    pageWidth > 0 ? pageWidth : Math.max(...spans.map((s) => s.x + s.width), 612);
  const minHalfGutter = Math.max(6, effectiveWidth * 0.012);
  const step = Math.max(4, effectiveWidth / 80);

  let bestGutter: {
    readonly gx: number;
    readonly score: number;
    readonly topY: number;
    readonly bottomY: number;
  } | null = null;

  for (let gx = effectiveWidth * 0.38; gx <= effectiveWidth * 0.62; gx += step) {
    const leftSpans: PdfTextSpan[] = [];
    const rightSpans: PdfTextSpan[] = [];
    const crossingSpans: PdfTextSpan[] = [];

    for (const s of spans) {
      if (s.x + s.width <= gx - minHalfGutter) {
        leftSpans.push(s);
      } else if (s.x >= gx + minHalfGutter) {
        rightSpans.push(s);
      } else {
        crossingSpans.push(s);
      }
    }

    if (leftSpans.length < 3 || rightSpans.length < 3) continue;

    const leftLines = groupSpansIntoLines(leftSpans);
    const rightLines = groupSpansIntoLines(rightSpans);
    if (leftLines.length < 3 || rightLines.length < 3) continue;

    // Require prose-like width/length on both sides so narrow key/value tables aren't split
    const avgLeftChars =
      leftLines.reduce((sum, l) => sum + l.plainText.length, 0) / leftLines.length;
    const avgRightChars =
      rightLines.reduce((sum, l) => sum + l.plainText.length, 0) / rightLines.length;
    const avgLeftWidth =
      leftLines.reduce((sum, l) => sum + (l.xMax - l.xMin), 0) / leftLines.length;
    const avgRightWidth =
      rightLines.reduce((sum, l) => sum + (l.xMax - l.xMin), 0) / rightLines.length;

    const bothProseWide =
      (avgLeftChars >= 24 && avgRightChars >= 24) ||
      (avgLeftWidth >= effectiveWidth * 0.25 && avgRightWidth >= effectiveWidth * 0.25);
    if (!bothProseWide) continue;

    const maxLeftY = Math.max(...leftLines.map((l) => l.y));
    const minLeftY = Math.min(...leftLines.map((l) => l.y));
    const maxRightY = Math.max(...rightLines.map((l) => l.y));
    const minRightY = Math.min(...rightLines.map((l) => l.y));

    const overlapTop = Math.min(maxLeftY, maxRightY);
    const overlapBottom = Math.max(minLeftY, minRightY);
    if (overlapTop <= overlapBottom) continue;

    const colTopY = Math.max(maxLeftY, maxRightY);
    const colBottomY = Math.min(minLeftY, minRightY);

    const crossingInBand = crossingSpans.filter((s) => s.y <= colTopY + 2 && s.y >= colBottomY - 2);
    const bandTotal = leftSpans.length + rightSpans.length + crossingInBand.length;
    if (crossingInBand.length > 0 && crossingInBand.length / Math.max(1, bandTotal) > 0.08) {
      continue;
    }

    const leftOverlap = leftLines.filter(
      (l) => l.y <= overlapTop + 8 && l.y >= overlapBottom - 8,
    ).length;
    const rightOverlap = rightLines.filter(
      (l) => l.y <= overlapTop + 8 && l.y >= overlapBottom - 8,
    ).length;
    if (leftOverlap < 2 || rightOverlap < 2) continue;

    const score = (leftLines.length + rightLines.length) * 10 - crossingInBand.length * 50;
    if (!bestGutter || score > bestGutter.score) {
      bestGutter = { gx, score, topY: colTopY, bottomY: colBottomY };
    }
  }

  if (!bestGutter) {
    return [lines.slice()];
  }

  const topSpans: PdfTextSpan[] = [];
  const leftColSpans: PdfTextSpan[] = [];
  const rightColSpans: PdfTextSpan[] = [];
  const bottomSpans: PdfTextSpan[] = [];

  for (const s of spans) {
    const crosses =
      s.x < bestGutter.gx + minHalfGutter && s.x + s.width > bestGutter.gx - minHalfGutter;
    if (s.y > bestGutter.topY + 4 || (crosses && s.y >= bestGutter.topY - 2)) {
      topSpans.push(s);
    } else if (s.y < bestGutter.bottomY - 4 || (crosses && s.y <= bestGutter.bottomY + 2)) {
      bottomSpans.push(s);
    } else if (s.x + s.width <= bestGutter.gx) {
      leftColSpans.push(s);
    } else {
      rightColSpans.push(s);
    }
  }

  const regions: PositionedLine[][] = [];
  for (const bucket of [topSpans, leftColSpans, rightColSpans, bottomSpans]) {
    const grouped = groupSpansIntoLines(bucket);
    if (grouped.length > 0) {
      regions.push(grouped);
    }
  }
  return regions.length > 0 ? regions : [lines.slice()];
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function escapeYamlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim();
}

export function reconstructMarkdown(
  pages: readonly ExtractedPdfPage[],
  options: ReconstructOptions = {},
): ReconstructResult {
  const detectTables = options.detectTables ?? true;
  const stripHeadersFooters = options.stripHeadersFooters ?? true;
  const includePageSeparators = options.includePageSeparators ?? false;
  const includeFrontmatter = options.includeFrontmatter ?? false;
  const rawPageLines = pages.map((p) => groupSpansIntoLines(p.spans));
  const { pages: pageLines, strippedCount: strippedHeaderFooterLines } = stripHeadersFooters
    ? stripRepeatingHeadersAndFooters(pages, rawPageLines)
    : { pages: rawPageLines, strippedCount: 0 };
  const allLines = pageLines.flat();
  const bodySize = inferBodyFontSize(allLines);
  const headingMap = buildHeadingSizeMap(allLines, bodySize);

  const blocks: MarkdownPreviewBlock[] = [];
  const markdownParts: string[] = [];
  let headingCount = 0;
  let tableCount = 0;
  let codeBlockCount = 0;
  let listItemCount = 0;

  interface ActiveListState {
    readonly ordered: boolean;
    readonly baseX: number;
    readonly items: { indent: number; xMin: number; runs: MarkdownInlineRun[] }[];
  }

  let hasEmittedPageContent = false;

  for (let pageIdx = 0; pageIdx < pageLines.length; pageIdx++) {
    const rawLines = pageLines[pageIdx];
    const pageMeta = pages[pageIdx];
    if (!rawLines || !pageMeta) continue;
    const regions = splitPageIntoReadingRegions(rawLines, pageMeta.width);
    const pagePartStart = markdownParts.length;

    if (includePageSeparators && hasEmittedPageContent && regions.some((r) => r.length > 0)) {
      blocks.push({ kind: 'hr' });
      markdownParts.push('---');
    }

    for (const lines of regions) {
      let paragraphRuns: MarkdownInlineRun[] = [];
      let codeLines: PositionedLine[] = [];
      let activeList: ActiveListState | null = null;
      let prevLine: PositionedLine | null = null;

      const flushParagraph = (): void => {
        if (paragraphRuns.length === 0) return;
        const md = formatRunsToMarkdown(paragraphRuns).trim();
        if (!md) {
          paragraphRuns = [];
          return;
        }
        blocks.push({ kind: 'paragraph', runs: paragraphRuns });
        markdownParts.push(md);
        paragraphRuns = [];
      };

      const flushCodeBlock = (): void => {
        if (codeLines.length === 0) return;
        const content = formatCodeBlockLines(codeLines);
        let maxRun = 0;
        for (const match of content.matchAll(/`+/g)) {
          if (match[0].length > maxRun) {
            maxRun = match[0].length;
          }
        }
        const fence = '`'.repeat(Math.max(3, maxRun + 1));
        codeBlockCount += 1;
        blocks.push({ kind: 'code', content });
        markdownParts.push(`${fence}\n${content}\n${fence}`);
        codeLines = [];
      };

      const flushList = (): void => {
        if (!activeList || activeList.items.length === 0) {
          activeList = null;
          return;
        }
        const list = activeList;
        activeList = null;
        listItemCount += list.items.length;

        const counters = new Map<number, number>();
        const mdLines = list.items.map((item) => {
          const prefixSpaces = '  '.repeat(item.indent);
          const text = formatRunsToMarkdown(item.runs).trim();
          if (!list.ordered) {
            return `${prefixSpaces}- ${text}`;
          }
          const nextNum = (counters.get(item.indent) ?? 0) + 1;
          counters.set(item.indent, nextNum);
          return `${prefixSpaces}${nextNum}. ${text}`;
        });

        blocks.push({
          kind: 'list',
          ordered: list.ordered,
          items: list.items.map((item) => ({ indent: item.indent, runs: item.runs })),
        });
        markdownParts.push(mdLines.join('\n'));
      };

      for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const line = lines[lineIdx];
        if (!line) continue;

        if (detectTables) {
          const table = tryDetectTableAt(lines, lineIdx, bodySize);
          if (table) {
            flushCodeBlock();
            flushList();
            flushParagraph();
            tableCount += 1;
            blocks.push({ kind: 'table', headers: table.headers, rows: table.rows });
            markdownParts.push(formatGfmTable(table.headers, table.rows));
            prevLine = lines[lineIdx + table.rowCount - 1] ?? line;
            lineIdx += table.rowCount - 1;
            continue;
          }
        }

        if (line.isMonospaceLine) {
          flushParagraph();
          flushList();
          const verticalGap = codeLines.length > 0 && prevLine ? prevLine.y - line.y : 0;
          if (codeLines.length > 0 && verticalGap > line.fontSize * 2.4) {
            flushCodeBlock();
          }
          codeLines.push(line);
          prevLine = line;
          continue;
        }

        flushCodeBlock();

        const headingLevel = detectHeadingLevel(line, bodySize, headingMap);
        if (headingLevel) {
          flushParagraph();
          flushList();
          headingCount += 1;
          blocks.push({ kind: 'heading', level: headingLevel, text: line.plainText });
          markdownParts.push(`${'#'.repeat(headingLevel)} ${line.plainText}`);
          prevLine = line;
          continue;
        }

        const verticalGap = prevLine ? prevLine.y - line.y : 0;
        const listPrefix = detectListPrefix(line.plainText);
        if (listPrefix) {
          flushParagraph();
          if (
            !activeList ||
            activeList.ordered !== listPrefix.ordered ||
            verticalGap > bodySize * 2.4
          ) {
            flushList();
            activeList = { ordered: listPrefix.ordered, baseX: line.xMin, items: [] };
          }
          const rawRuns = buildLineInlineRuns(line.spans, line.fontSize);
          const itemRuns = stripLeadingCharsFromRuns(rawRuns, listPrefix.prefixLength);
          const indent = Math.max(
            0,
            Math.min(
              3,
              Math.floor((line.xMin - activeList.baseX + 2) / Math.max(12, bodySize * 1.4)),
            ),
          );
          activeList.items.push({ indent, xMin: line.xMin, runs: itemRuns });
          prevLine = line;
          continue;
        }

        // Wrapped continuation of an active list item
        if (activeList && activeList.items.length > 0 && verticalGap <= bodySize * 1.85) {
          const lastItem = activeList.items.at(-1);
          if (lastItem && line.xMin >= lastItem.xMin - 4) {
            const lineRuns = buildLineInlineRuns(line.spans, line.fontSize);
            lastItem.runs = mergeRunsAcrossLineBreak(lastItem.runs, lineRuns);
            prevLine = line;
            continue;
          }
        }

        flushList();

        const isNewParagraph = prevLine !== null && verticalGap > bodySize * 1.85;
        if (isNewParagraph) {
          flushParagraph();
        }
        const lineRuns = buildLineInlineRuns(line.spans, line.fontSize);
        paragraphRuns = mergeRunsAcrossLineBreak(paragraphRuns, lineRuns);
        prevLine = line;
      }
      flushCodeBlock();
      flushList();
      flushParagraph();
    }

    if (markdownParts.length > pagePartStart) {
      hasEmittedPageContent = true;
    }
  }

  const bodyMarkdown = markdownParts.join('\n\n');
  let markdown = bodyMarkdown;
  if (includeFrontmatter && bodyMarkdown.length > 0) {
    const fmLines = ['---'];
    if (options.documentTitle?.trim()) {
      fmLines.push(`title: "${escapeYamlString(options.documentTitle)}"`);
    }
    fmLines.push(`pages: ${pages.length}`);
    fmLines.push('---');
    markdown = `${fmLines.join('\n')}\n\n${bodyMarkdown}`;
  }
  const words = countWords(markdown);
  const characters = markdown.length;
  const estimatedTokens = words > 0 ? Math.max(1, Math.round(characters / 4)) : 0;

  return {
    markdown,
    blocks,
    stats: {
      pagesProcessed: pages.length,
      headingCount,
      tableCount,
      codeBlockCount,
      listItemCount,
      strippedHeaderFooterLines,
      characters,
      words,
      estimatedTokens,
    },
  };
}
