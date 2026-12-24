export type PageRangeResult =
  | { readonly ok: true; readonly pages: readonly number[] }
  | { readonly ok: false; readonly error: string };

/**
 * Parses a human-friendly 1-based page range string (`All`, `1-5, 8`, etc.)
 * into sorted, deduplicated 1-based page numbers within `1..totalPages`.
 */
export function parsePageRange(input: string, totalPages: number): PageRangeResult {
  const trimmed = input.trim();
  if (totalPages <= 0) {
    return trimmed === '' || /^all$/i.test(trimmed)
      ? { ok: true, pages: [] }
      : { ok: false, error: 'Document has no pages.' };
  }

  if (trimmed === '' || /^all$/i.test(trimmed)) {
    return {
      ok: true,
      pages: Array.from({ length: totalPages }, (_, index) => index + 1),
    };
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
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
        return {
          ok: false,
          error: `Page range "${part}" is out of bounds (1–${totalPages}).`,
        };
      }
      if (start > end) {
        return { ok: false, error: `Invalid reversed range "${part}".` };
      }
      for (let page = start; page <= end; page++) {
        selected.add(page);
      }
      continue;
    }

    const singleMatch = /^(\d+)$/.exec(part);
    if (singleMatch) {
      const page = Number(singleMatch[1]);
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
