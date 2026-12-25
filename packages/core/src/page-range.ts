export type PageRangeResult =
  | { readonly ok: true; readonly pages: readonly number[] }
  | { readonly ok: false; readonly error: string };

export interface ParsePageRangeOptions {
  /** When true (default), blank input resolves to all pages `1..totalPages`; when false, resolves to `[]`. */
  readonly emptyMeansAll?: boolean;
  /** When true (default), `"all"` (case-insensitive) resolves to all pages `1..totalPages`. */
  readonly allowAllKeyword?: boolean;
}

/**
 * Parses a human-friendly 1-based page range string (`All`, `1-3, 5`, etc.)
 * into sorted, deduplicated 1-based page numbers within `1..totalPages`.
 */
export function parsePageRange(
  input: string,
  totalPages: number,
  options: ParsePageRangeOptions = {},
): PageRangeResult {
  const emptyMeansAll = options.emptyMeansAll ?? true;
  const allowAllKeyword = options.allowAllKeyword ?? true;
  const trimmed = input.trim();

  if (trimmed === '') {
    if (!emptyMeansAll || !Number.isInteger(totalPages) || totalPages <= 0) {
      return { ok: true, pages: [] };
    }
    return {
      ok: true,
      pages: Array.from({ length: totalPages }, (_, index) => index + 1),
    };
  }

  if (allowAllKeyword && /^all$/i.test(trimmed)) {
    if (!Number.isInteger(totalPages) || totalPages <= 0) {
      return { ok: true, pages: [] };
    }
    return {
      ok: true,
      pages: Array.from({ length: totalPages }, (_, index) => index + 1),
    };
  }

  if (!Number.isInteger(totalPages) || totalPages <= 0) {
    return { ok: false, error: 'Document has no pages.' };
  }

  const selected = new Set<number>();
  const parts = trimmed.split(',');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) {
      return { ok: false, error: 'Invalid page range (empty segment).' };
    }

    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1] ?? '', 10);
      const end = Number.parseInt(rangeMatch[2] ?? '', 10);
      if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
        return {
          ok: false,
          error: `Page range "${part}" is out of bounds (1–${totalPages}).`,
        };
      }
      if (start > end) {
        return { ok: false, error: `Invalid reversed range "${part}".` };
      }
      for (let page = start; page <= end; page += 1) {
        selected.add(page);
      }
      continue;
    }

    if (/^\d+$/.test(part)) {
      const page = Number.parseInt(part, 10);
      if (page < 1 || page > totalPages) {
        return {
          ok: false,
          error: `Page ${page} is out of bounds (1–${totalPages}).`,
        };
      }
      selected.add(page);
      continue;
    }

    return { ok: false, error: `Unrecognized page range token "${part}".` };
  }

  const pages = Array.from(selected);
  pages.sort((a, b) => a - b);
  return {
    ok: true,
    pages,
  };
}
