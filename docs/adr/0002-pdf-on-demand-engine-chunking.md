---
status: accepted
---

# Dynamic on-demand loading for `@cantoo/pdf-lib` and `pdfjs-dist` in `/pdf`

`docs/SPEC.md` §4.4 mandates `@cantoo/pdf-lib` and `pdfjs-dist` for **PDF Organizer & Redactor**, while §5.3 sets a `<= 200 KB gz` per-**Tool** lazy JS budget. Upstream `@cantoo/pdf-lib` alone bundles to ~`239 KB gz` (due to `PDFDocument` statically referencing `PDFPage`, `culori`, and standard font metrics) and `pdfjs-dist`'s main thread adds ~`129 KB gz`, making it impossible to stay under `200 KB gz` if both are statically imported at route entry. We import both libraries via dynamic `import()` inside `pdf-engine.ts` only after file intake or export, keeping the `/pdf` route chunk at ~`26 KB gz` (`<= 200 KB gz`) while `scripts/check-bundle-budget.mjs` transparently logs on-demand engine chunk sizes.

## Consequences

- Opening `/pdf` downloads only the lean `/pdf` workbench chunk; `@cantoo/pdf-lib`, `pdfjs-dist`, and `pdf.worker.min.mjs` fetch on first PDF drop/export or during `/about`'s one-click offline warm-up (`offline-assets.json`).
- Keep `@cantoo/pdf-lib` and `pdfjs-dist` strictly behind dynamic `import()` inside `@suite/engine-pdf` (per [ADR-0003](0003-lazy-shared-engine-packages.md)), with `packages/tools/tool-pdf/src/pdf-engine.ts` delegating through dynamic `import('@suite/engine-pdf')` (type-only `import type` at top level).
