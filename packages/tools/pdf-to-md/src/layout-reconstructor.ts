import { clampNumber } from '@tools/core';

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
  readonly runs: readonly MarkdownInlineRun[];
  readonly plainText: string;
}

interface EmitSink {
  readonly blocks: MarkdownPreviewBlock[];
  readonly parts: string[];
  headings: number;
  tables: number;
  codeBlocks: number;
  listItems: number;
}

const BOLD_RE = /(?:bold|black|heavy|semibold|demibold|extrabold|ultrabold)/i;
const ITALIC_RE = /(?:italic|oblique|slanted|cursiv)/i;
const MONO_RE =
  /(?:courier|consolas|menlo|monaco|mono|fira\s?code|jetbrains|inconsolata|source\s?code|lucida\s?console|fixed|typewriter|cmtt)/i;
const BULLET_PREFIX_RE = /^([•◦▪▫‣⁃–—\-*+]\s+)\S/;
const ORDERED_PREFIX_RE = /^((?:\d+[.)]|[a-zA-Z]\)|\(\d+\))\s+)\S/;
const PAGE_NUMBER_LINE_RE =
  /^(?:(?:page|p\.?|pg\.?)\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?$|^[-–—]\s*\d+\s*[-–—]$/i;

const RUN_FMT: Record<InlineRunKind, (t: string) => string> = {
  text: (t) => t,
  bold: (t) => `**${t}**`,
  italic: (t) => `*${t}*`,
  boldItalic: (t) => `***${t}***`,
  code: (t) => (t.includes('`') ? `\`\` ${t} \`\`` : `\`${t}\``),
};

const hasFont = (s: PdfTextSpan, re: RegExp): boolean =>
  re.test(s.fontName) || re.test(s.fontFamily ?? '');
const roundHalfPt = (n: number): number => Math.round(n * 2) / 2;
const sortCopy = <T>(items: readonly T[], cmp: (a: T, b: T) => number): T[] => {
  const copy = [...items];
  copy.sort(cmp);
  return copy;
};
const formatRuns = (runs: readonly MarkdownInlineRun[]): string =>
  runs.map((r) => RUN_FMT[r.kind](r.text)).join('');
const runsToPlain = (runs: readonly MarkdownInlineRun[]): string =>
  runs
    .map((r) => r.text)
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

function classifySpan(s: PdfTextSpan): InlineRunKind {
  if (hasFont(s, MONO_RE)) return 'code';
  const bold = hasFont(s, BOLD_RE);
  const italic = hasFont(s, ITALIC_RE);
  return bold && italic ? 'boldItalic' : bold ? 'bold' : italic ? 'italic' : 'text';
}

function appendRun(
  runs: { kind: InlineRunKind; text: string }[],
  kind: InlineRunKind,
  text: string,
): void {
  if (!text) return;
  const prev = runs.at(-1);
  if (prev?.kind === kind) prev.text += text;
  else runs.push({ kind, text });
}

function normalizeRuns(runs: readonly MarkdownInlineRun[]): MarkdownInlineRun[] {
  const out: { kind: InlineRunKind; text: string }[] = [];
  for (const r of runs) {
    const core = r.kind === 'text' ? '' : r.text.trim();
    if (!core) {
      appendRun(out, 'text', r.text);
      continue;
    }
    appendRun(out, 'text', /^(\s+)/.exec(r.text)?.[1] ?? '');
    appendRun(out, r.kind, core);
    appendRun(out, 'text', /(\s+)$/.exec(r.text)?.[1] ?? '');
  }
  for (const fromEnd of [false, true]) {
    while (out.length > 0) {
      const idx = fromEnd ? out.length - 1 : 0;
      const item = out[idx];
      if (item?.kind !== 'text') break;
      const t = item.text.replace(fromEnd ? /\s+$/ : /^\s+/, '');
      if (t) {
        out[idx] = { kind: 'text', text: t };
        break;
      }
      if (fromEnd) out.pop();
      else out.shift();
    }
  }
  return out;
}

function buildLineRuns(spans: readonly PdfTextSpan[], fontSize: number): MarkdownInlineRun[] {
  const runs: { kind: InlineRunKind; text: string }[] = [];
  let prevEnd: number | null = null;
  let lastChar = '';
  const minGap = Math.max(1.2, 0.18 * fontSize);
  for (const s of spans) {
    if (!s.str) continue;
    const kind = classifySpan(s);
    if (prevEnd !== null && s.x - prevEnd > minGap && !/\s/.test(lastChar) && !/^\s/.test(s.str)) {
      appendRun(runs, runs.at(-1)?.kind === kind ? kind : 'text', ' ');
    }
    appendRun(runs, kind, s.str);
    lastChar = s.str.slice(-1);
    prevEnd = s.x + s.width;
  }
  return normalizeRuns(runs);
}

function mergeRunsAcrossBreak(
  existing: readonly MarkdownInlineRun[],
  next: readonly MarkdownInlineRun[],
): MarkdownInlineRun[] {
  if (!existing.length) return [...next];
  if (!next.length) return [...existing];
  const prevLast = existing.at(-1);
  const nextFirst = next[0];
  if (prevLast && nextFirst && /[A-Za-z](-|\u00AD)$/.test(prevLast.text)) {
    if (/^[a-z]/.test(nextFirst.text)) {
      const trimmed = prevLast.text.slice(0, -1);
      return normalizeRuns([
        ...existing.slice(0, -1),
        ...(trimmed ? [{ kind: prevLast.kind, text: trimmed }] : []),
        ...next,
      ]);
    }
    if (/^[A-Z]/.test(nextFirst.text)) return normalizeRuns([...existing, ...next]);
  }
  return normalizeRuns([...existing, { kind: 'text', text: ' ' }, ...next]);
}

function detectListPrefix(text: string): { ordered: boolean; len: number } | null {
  const b = BULLET_PREFIX_RE.exec(text);
  if (b?.[1]) return { ordered: false, len: b[1].length };
  const o = ORDERED_PREFIX_RE.exec(text);
  return o?.[1] ? { ordered: true, len: o[1].length } : null;
}

function stripLeadingRuns(runs: readonly MarkdownInlineRun[], count: number): MarkdownInlineRun[] {
  let rem = count;
  const out: MarkdownInlineRun[] = [];
  for (const r of runs) {
    if (rem <= 0) out.push(r);
    else if (r.text.length <= rem) rem -= r.text.length;
    else {
      out.push({ kind: r.kind, text: r.text.slice(rem) });
      rem = 0;
    }
  }
  return normalizeRuns(out);
}

function groupSpansIntoLines(spans: readonly PdfTextSpan[]): PositionedLine[] {
  const nonEmpty = spans.filter((s) => s.str.trim().length > 0);
  if (!nonEmpty.length) return [];

  const clusters: { y: number; minFont: number; spans: PdfTextSpan[] }[] = [];
  for (const s of sortCopy(nonEmpty, (a, b) => b.y - a.y || a.x - b.x)) {
    const size = s.fontSize > 0 ? s.fontSize : 11;
    const tol = Math.max(2, 0.45 * Math.min(size, clusters.at(-1)?.minFont ?? 11));
    let matched: (typeof clusters)[number] | undefined;
    for (let i = clusters.length - 1; i >= 0; i--) {
      const c = clusters[i];
      if (!c) continue;
      if (Math.abs(c.y - s.y) <= tol) {
        matched = c;
        break;
      }
      if (c.y - s.y > tol * 2) break;
    }
    if (matched) {
      matched.spans.push(s);
      matched.minFont = Math.min(matched.minFont, size);
    } else clusters.push({ y: s.y, minFont: size, spans: [s] });
  }

  return sortCopy(
    clusters
      .map((cluster) => {
        const ordered = sortCopy(cluster.spans, (a, b) => a.x - b.x);
        let weighted = 0,
          chars = 0,
          bold = 0,
          mono = 0,
          xMin = Infinity,
          xMax = -Infinity;
        for (const s of ordered) {
          const len = s.str.trim().length;
          weighted += (s.fontSize > 0 ? s.fontSize : 11) * len;
          chars += len;
          if (hasFont(s, BOLD_RE)) bold += len;
          if (hasFont(s, MONO_RE)) mono += len;
          xMin = Math.min(xMin, s.x);
          xMax = Math.max(xMax, s.x + s.width);
        }
        const fontSize = chars > 0 ? weighted / chars : 11;
        const runs = buildLineRuns(ordered, fontSize);
        return {
          y: cluster.y,
          xMin,
          xMax,
          fontSize,
          isAllBold: chars > 0 && bold / chars >= 0.85,
          isMonospaceLine: chars > 0 && mono / chars >= 0.8,
          spans: ordered,
          runs,
          plainText: runsToPlain(runs),
        };
      })
      .filter((l) => l.plainText.length > 0),
    (a, b) => b.y - a.y || a.xMin - b.xMin,
  );
}

function inferBodyAndHeadings(allLines: readonly PositionedLine[]) {
  const hist = new Map<number, number>();
  for (const l of allLines) {
    const b = roundHalfPt(l.fontSize);
    hist.set(b, (hist.get(b) ?? 0) + l.plainText.replace(/\s+/g, '').length);
  }
  let bodySize = 11,
    bestW = -1;
  for (const [size, w] of hist) {
    if (w > bestW || (w === bestW && size < bodySize)) {
      bestW = w;
      bodySize = size;
    }
  }
  const distinct = new Set<number>();
  for (const l of allLines) {
    const r = roundHalfPt(l.fontSize);
    if (r >= bodySize * 1.15 && l.plainText.length <= 180) distinct.add(r);
  }
  const headingMap = new Map<number, 1 | 2 | 3>(
    sortCopy([...distinct], (a, b) => b - a).map((s, i) => [s, i === 0 ? 1 : i === 1 ? 2 : 3]),
  );
  return { bodySize, headingMap };
}

function detectHeading(
  l: PositionedLine,
  bodySize: number,
  map: ReadonlyMap<number, 1 | 2 | 3>,
): 1 | 2 | 3 | null {
  if (l.isMonospaceLine || l.plainText.length > 180) return null;
  const mapped = map.get(roundHalfPt(l.fontSize));
  if (mapped) return mapped;
  return l.isAllBold &&
    l.fontSize >= bodySize * 1.05 &&
    l.plainText.length <= 120 &&
    !/[.,;:]$/.test(l.plainText)
    ? 3
    : null;
}

function nearestIdx(values: readonly number[], target: number, maxDist: number): number {
  let best = -1,
    bestD = Infinity;
  for (let i = 0; i < values.length; i++) {
    const d = Math.abs((values[i] ?? 0) - target);
    if (d <= maxDist && d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function splitCells(line: PositionedLine): { xStart: number; text: string }[] {
  const gap = Math.max(12, line.fontSize * 1.6);
  const groups: PdfTextSpan[][] = [];
  let cur: PdfTextSpan[] = [];
  let prevEnd: number | null = null;
  for (const s of line.spans) {
    if (prevEnd !== null && s.x - prevEnd >= gap && cur.length) {
      groups.push(cur);
      cur = [s];
    } else cur.push(s);
    prevEnd = Math.max(prevEnd ?? s.x + s.width, s.x + s.width);
  }
  if (cur.length) groups.push(cur);
  return groups
    .map((g) => ({ xStart: g[0]?.x ?? 0, text: runsToPlain(buildLineRuns(g, line.fontSize)) }))
    .filter((c) => c.text.length > 0);
}

function tryDetectTable(lines: readonly PositionedLine[], start: number, bodySize: number) {
  const first = lines[start];
  if (!first || first.isMonospaceLine) return null;
  const firstCells = splitCells(first);
  if (firstCells.length < 2) return null;

  const rows = [firstCells];
  let prevY = first.y;
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l || l.isMonospaceLine || prevY - l.y > bodySize * 2.6) break;
    const cells = splitCells(l);
    if (cells.length < 2) break;
    rows.push(cells);
    prevY = l.y;
  }
  if (rows.length < 2) return null;

  const tol = Math.max(16, bodySize * 1.6);
  const clusters: { sum: number; count: number; mean: number }[] = [];
  for (const row of rows) {
    for (const cell of row) {
      const idx = nearestIdx(
        clusters.map((c) => c.mean),
        cell.xStart,
        tol,
      );
      const best = idx >= 0 ? clusters[idx] : undefined;
      if (best) {
        best.sum += cell.xStart;
        best.count += 1;
        best.mean = best.sum / best.count;
      } else clusters.push({ sum: cell.xStart, count: 1, mean: cell.xStart });
    }
  }
  const anchors = sortCopy(
    clusters.filter((c) => c.count >= 2).map((c) => c.mean),
    (a, b) => a - b,
  );
  if (anchors.length < 2) return null;

  const matrix = rows.map((row) => {
    const slots = Array.from({ length: anchors.length }, () => '');
    for (const cell of row) {
      const idx = Math.max(0, nearestIdx(anchors, cell.xStart, Infinity));
      slots[idx] = slots[idx] ? `${slots[idx]} ${cell.text}` : cell.text;
    }
    return slots;
  });
  const [headers, ...body] = matrix;
  return headers && body.length > 0 ? { headers, rows: body, rowCount: rows.length } : null;
}

const gfmRow = (cells: readonly string[]): string =>
  `| ${cells.map((v) => v.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()).join(' | ')} |`;
const formatGfmTable = (headers: readonly string[], rows: readonly (readonly string[])[]): string =>
  [gfmRow(headers), `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map(gfmRow)].join('\n');

const bandKey = (t: string): string =>
  t.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
const isHdr = (l: PositionedLine, h: number, i: number): boolean =>
  h > 0 && (l.y >= h * 0.88 || (i === 0 && l.y >= h * 0.84));
const isFtr = (l: PositionedLine, h: number, i: number, n: number): boolean =>
  h > 0 && (l.y <= h * 0.12 || (i === n - 1 && l.y <= h * 0.16));

function stripHeadersAndFooters(
  pages: readonly ExtractedPdfPage[],
  pageLines: readonly (readonly PositionedLine[])[],
) {
  const counts = [new Map<string, Set<number>>(), new Map<string, Set<number>>()] as const;
  const add = (slot: 0 | 1, text: string, p: number): void => {
    const k = bandKey(text);
    if (k) counts[slot].set(k, (counts[slot].get(k) ?? new Set<number>()).add(p));
  };
  pageLines.forEach((lines, p) => {
    const h = pages[p]?.height ?? 792;
    lines.forEach((l, i) => {
      if (isHdr(l, h, i)) add(0, l.plainText, p);
      if (isFtr(l, h, i, lines.length)) add(1, l.plainText, p);
    });
  });

  const minPages = pages.length >= 3 ? Math.max(2, Math.ceil(pages.length * 0.4)) : 2;
  const rep = counts.map(
    (m) => new Set([...m.entries()].filter(([, s]) => s.size >= minPages).map(([k]) => k)),
  );
  let strippedCount = 0;
  const filtered = pageLines.map((lines, p) => {
    const h = pages[p]?.height ?? 792;
    return lines.filter((l, i) => {
      const inH = isHdr(l, h, i),
        inF = isFtr(l, h, i, lines.length);
      if (!inH && !inF) return true;
      const k = bandKey(l.plainText);
      const drop =
        PAGE_NUMBER_LINE_RE.test(l.plainText.trim()) ||
        (inH && Boolean(rep[0]?.has(k))) ||
        (inF && Boolean(rep[1]?.has(k)));
      if (drop) strippedCount += 1;
      return !drop;
    });
  });
  return { pages: filtered, strippedCount };
}

function measureCol(lines: readonly PositionedLine[]) {
  let chars = 0,
    width = 0,
    minY = Infinity,
    maxY = -Infinity;
  for (const l of lines) {
    chars += l.plainText.length;
    width += l.xMax - l.xMin;
    if (l.y < minY) minY = l.y;
    if (l.y > maxY) maxY = l.y;
  }
  return { avgChars: chars / lines.length, avgWidth: width / lines.length, minY, maxY };
}

function splitReadingRegions(
  lines: readonly PositionedLine[],
  pageWidth: number,
): PositionedLine[][] {
  if (lines.length < 4) return [[...lines]];
  const spans = lines.flatMap((l) => l.spans);
  if (spans.length < 6) return [[...lines]];

  const effW = pageWidth > 0 ? pageWidth : Math.max(...spans.map((s) => s.x + s.width), 612);
  const halfG = Math.max(6, effW * 0.012);
  let best: { gx: number; score: number; topY: number; bottomY: number } | null = null;

  for (let gx = effW * 0.38; gx <= effW * 0.62; gx += Math.max(4, effW / 80)) {
    const left: PdfTextSpan[] = [],
      right: PdfTextSpan[] = [],
      cross: PdfTextSpan[] = [];
    for (const s of spans) {
      if (s.x + s.width <= gx - halfG) left.push(s);
      else if (s.x >= gx + halfG) right.push(s);
      else cross.push(s);
    }
    if (left.length < 3 || right.length < 3) continue;
    const lLines = groupSpansIntoLines(left),
      rLines = groupSpansIntoLines(right);
    if (lLines.length < 3 || rLines.length < 3) continue;

    const l = measureCol(lLines),
      r = measureCol(rLines);
    const prose =
      (l.avgChars >= 24 && r.avgChars >= 24) ||
      (l.avgWidth >= effW * 0.25 && r.avgWidth >= effW * 0.25);
    const oTop = Math.min(l.maxY, r.maxY),
      oBot = Math.max(l.minY, r.minY);
    if (!prose || oTop <= oBot) continue;

    const topY = Math.max(l.maxY, r.maxY),
      bottomY = Math.min(l.minY, r.minY);
    const crossN = cross.filter((s) => s.y <= topY + 2 && s.y >= bottomY - 2).length;
    if (crossN > 0 && crossN / Math.max(1, left.length + right.length + crossN) > 0.08) continue;
    const inO = (col: readonly PositionedLine[]): number =>
      col.filter((line) => line.y <= oTop + 8 && line.y >= oBot - 8).length;
    if (inO(lLines) < 2 || inO(rLines) < 2) continue;

    const score = (lLines.length + rLines.length) * 10 - crossN * 50;
    if (!best || score > best.score) best = { gx, score, topY, bottomY };
  }
  if (!best) return [[...lines]];

  const buckets: [PdfTextSpan[], PdfTextSpan[], PdfTextSpan[], PdfTextSpan[]] = [[], [], [], []];
  for (const s of spans) {
    const xCross = s.x < best.gx + halfG && s.x + s.width > best.gx - halfG;
    if (s.y > best.topY + 4 || (xCross && s.y >= best.topY - 2)) buckets[0].push(s);
    else if (s.y < best.bottomY - 4 || (xCross && s.y <= best.bottomY + 2)) buckets[3].push(s);
    else if (s.x + s.width <= best.gx) buckets[1].push(s);
    else buckets[2].push(s);
  }
  const regions = buckets.map(groupSpansIntoLines).filter((g) => g.length > 0);
  return regions.length ? regions : [[...lines]];
}

function serializeCodeBlock(code: readonly PositionedLine[]): { content: string; md: string } {
  const minX = Math.min(...code.map((l) => l.xMin));
  const charW = Math.max(4, (code[0]?.fontSize ?? 10) * 0.6);
  const content = code
    .map((l) => `${' '.repeat(Math.max(0, Math.round((l.xMin - minX) / charW)))}${l.plainText}`)
    .join('\n');
  let maxRun = 0;
  for (const m of content.matchAll(/`+/g)) maxRun = Math.max(maxRun, m[0].length);
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  return { content, md: `${fence}\n${content}\n${fence}` };
}

function serializeList(
  ordered: boolean,
  items: readonly { indent: number; runs: readonly MarkdownInlineRun[] }[],
): string {
  const counts = new Map<number, number>();
  return items
    .map((item) => {
      const pad = '  '.repeat(item.indent);
      const text = formatRuns(item.runs).trim();
      if (!ordered) return `${pad}- ${text}`;
      const n = (counts.get(item.indent) ?? 0) + 1;
      counts.set(item.indent, n);
      return `${pad}${n}. ${text}`;
    })
    .join('\n');
}

function reconstructRegion(
  lines: readonly PositionedLine[],
  bodySize: number,
  headingMap: ReadonlyMap<number, 1 | 2 | 3>,
  detectTables: boolean,
  sink: EmitSink,
): void {
  let para: MarkdownInlineRun[] = [];
  let code: PositionedLine[] = [];
  let list: {
    ordered: boolean;
    baseX: number;
    items: { indent: number; xMin: number; runs: MarkdownInlineRun[] }[];
  } | null = null;
  let prev: PositionedLine | null = null;

  const emit = (block: MarkdownPreviewBlock, md: string): void => {
    sink.blocks.push(block);
    sink.parts.push(md);
  };
  const flushPara = (): void => {
    if (!para.length) return;
    const md = formatRuns(para).trim();
    if (md) emit({ kind: 'paragraph', runs: para }, md);
    para = [];
  };
  const flushCode = (): void => {
    if (!code.length) return;
    const { content, md } = serializeCodeBlock(code);
    sink.codeBlocks += 1;
    emit({ kind: 'code', content }, md);
    code = [];
  };
  const flushList = (): void => {
    if (list?.items.length) {
      sink.listItems += list.items.length;
      const items = list.items.map(({ indent, runs }) => ({ indent, runs }));
      emit({ kind: 'list', ordered: list.ordered, items }, serializeList(list.ordered, items));
    }
    list = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;

    if (detectTables) {
      const table = tryDetectTable(lines, i, bodySize);
      if (table) {
        flushCode();
        flushList();
        flushPara();
        sink.tables += 1;
        emit(
          { kind: 'table', headers: table.headers, rows: table.rows },
          formatGfmTable(table.headers, table.rows),
        );
        prev = lines[i + table.rowCount - 1] ?? line;
        i += table.rowCount - 1;
        continue;
      }
    }

    if (line.isMonospaceLine) {
      flushPara();
      flushList();
      if (code.length && prev && prev.y - line.y > line.fontSize * 2.4) flushCode();
      code.push(line);
      prev = line;
      continue;
    }
    flushCode();

    const level = detectHeading(line, bodySize, headingMap);
    if (level) {
      flushPara();
      flushList();
      sink.headings += 1;
      emit(
        { kind: 'heading', level, text: line.plainText },
        `${'#'.repeat(level)} ${line.plainText}`,
      );
      prev = line;
      continue;
    }

    const gap = prev ? prev.y - line.y : 0;
    const prefix = detectListPrefix(line.plainText);
    if (prefix) {
      flushPara();
      if (!list || list.ordered !== prefix.ordered || gap > bodySize * 2.4) {
        flushList();
        list = { ordered: prefix.ordered, baseX: line.xMin, items: [] };
      }
      const indent = clampNumber(
        Math.floor((line.xMin - list.baseX + 2) / Math.max(12, bodySize * 1.4)),
        0,
        3,
      );
      list.items.push({ indent, xMin: line.xMin, runs: stripLeadingRuns(line.runs, prefix.len) });
      prev = line;
      continue;
    }

    const lastItem = list && gap <= bodySize * 1.85 ? list.items.at(-1) : undefined;
    if (lastItem && line.xMin >= lastItem.xMin - 4) {
      lastItem.runs = mergeRunsAcrossBreak(lastItem.runs, line.runs);
      prev = line;
      continue;
    }

    flushList();
    if (prev && gap > bodySize * 1.85) flushPara();
    para = mergeRunsAcrossBreak(para, line.runs);
    prev = line;
  }
  flushCode();
  flushList();
  flushPara();
}

export function reconstructMarkdown(
  pages: readonly ExtractedPdfPage[],
  options: ReconstructOptions = {},
): ReconstructResult {
  const rawPageLines = pages.map((p) => groupSpansIntoLines(p.spans));
  const { pages: pageLines, strippedCount } =
    (options.stripHeadersFooters ?? true)
      ? stripHeadersAndFooters(pages, rawPageLines)
      : { pages: rawPageLines, strippedCount: 0 };
  const { bodySize, headingMap } = inferBodyAndHeadings(pageLines.flat());
  const sink: EmitSink = {
    blocks: [],
    parts: [],
    headings: 0,
    tables: 0,
    codeBlocks: 0,
    listItems: 0,
  };
  let hasContent = false;

  pageLines.forEach((rawLines, idx) => {
    const pageMeta = pages[idx];
    if (!pageMeta) return;
    const regions = splitReadingRegions(rawLines, pageMeta.width);
    const startLen = sink.parts.length;
    if (options.includePageSeparators && hasContent && regions.some((r) => r.length > 0)) {
      sink.blocks.push({ kind: 'hr' });
      sink.parts.push('---');
    }
    for (const lines of regions) {
      reconstructRegion(lines, bodySize, headingMap, options.detectTables ?? true, sink);
    }
    if (sink.parts.length > startLen) hasContent = true;
  });

  const body = sink.parts.join('\n\n');
  let markdown = body;
  if (options.includeFrontmatter && body) {
    const title = options.documentTitle
      ?.replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r?\n/g, ' ')
      .trim();
    markdown = `${['---', ...(title ? [`title: "${title}"`] : []), `pages: ${pages.length}`, '---'].join('\n')}\n\n${body}`;
  }

  const trimmed = markdown.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const characters = markdown.length;

  return {
    markdown,
    blocks: sink.blocks,
    stats: {
      pagesProcessed: pages.length,
      headingCount: sink.headings,
      tableCount: sink.tables,
      codeBlockCount: sink.codeBlocks,
      listItemCount: sink.listItems,
      strippedHeaderFooterLines: strippedCount,
      characters,
      words,
      estimatedTokens: words > 0 ? Math.max(1, Math.round(characters / 4)) : 0,
    },
  };
}
