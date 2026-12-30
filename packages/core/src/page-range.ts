export type PageRangeResult =
  | { readonly ok: true; readonly pages: readonly number[] }
  | { readonly ok: false; readonly error: string };

export interface ParsePageRangeOptions {
  readonly emptyMeansAll?: boolean;
  readonly allowAllKeyword?: boolean;
}

export function parsePageRange(
  input: string,
  totalPages: number,
  options: ParsePageRangeOptions = {},
): PageRangeResult {
  const { emptyMeansAll = true, allowAllKeyword = true } = options;
  const trimmed = input.trim();
  const validTotal = Number.isInteger(totalPages) && totalPages > 0;
  const allPages = (): readonly number[] =>
    validTotal ? Array.from({ length: totalPages }, (_, i) => i + 1) : [];

  if (trimmed === '') return { ok: true, pages: emptyMeansAll ? allPages() : [] };
  if (allowAllKeyword && /^all$/i.test(trimmed)) return { ok: true, pages: allPages() };
  if (!validTotal) return { ok: false, error: 'Document has no pages.' };

  const selected = new Set<number>();
  for (const rawPart of trimmed.split(',')) {
    const part = rawPart.trim();
    if (!part) return { ok: false, error: 'Invalid page range (empty segment).' };

    const range = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (range) {
      const start = Number.parseInt(range[1] ?? '', 10);
      const end = Number.parseInt(range[2] ?? '', 10);
      if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
        return { ok: false, error: `Page range "${part}" is out of bounds (1–${totalPages}).` };
      }
      if (start > end) return { ok: false, error: `Invalid reversed range "${part}".` };
      for (let p = start; p <= end; p += 1) selected.add(p);
    } else if (/^\d+$/.test(part)) {
      const page = Number.parseInt(part, 10);
      if (page < 1 || page > totalPages) {
        return { ok: false, error: `Page ${page} is out of bounds (1–${totalPages}).` };
      }
      selected.add(page);
    } else {
      return { ok: false, error: `Unrecognized page range token "${part}".` };
    }
  }
  const pages = Array.from(selected);
  pages.sort((a, b) => a - b);
  return { ok: true, pages };
}
