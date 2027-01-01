---
status: accepted
---

# Zero-dependency, Shell-excluded codec and error-contract modules in `@tools/core`

Supersedes [ADR-0006](0006-pure-png-metadata-strip-in-core.md). [ADR-0002](0002-pdf-on-demand-engine-chunking.md) and [ADR-0003](0003-lazy-shared-engine-packages.md) keep `packages/engines/*` strictly behind dynamic `import()` and forbid cross-**Engine** imports, while [ADR-0009](0009-shell-budget-and-vue-ergonomics.md) caps the initial **Shell** at `<= 50 KB gz`. Several tiny, zero-dependency domain primitives are needed synchronously across multiple **Tools** and **Engines** without triggering lazy vendor downloads: pure PNG metadata stripping (`png-metadata.ts`, used by both `@tools/engine-image` and `@tools/engine-pdf`), WinAnsi glyph validation and normalization (`winansi.ts`, used synchronously by **Invoice**, **Resume**, **Fill**, and `@tools/engine-pdf`), and the typed `PdfEngineError` contract (`pdf-error.ts`, caught across 7 PDF **Tools** before or after dynamically loading `@tools/engine-pdf`). Hosting them in `@tools/core` outside `EXCLUDED_CORE_MODULES_RE` (so Rolldown bundles them into the lazy `ui-workbench` chunk with `0 B` **Shell** cost) eliminates copy-pasted tables, duck-typed error checks, and cross-**Engine** imports.

## Considered Options

- **Keep domain codecs and error classes strictly inside lazy `packages/engines/*`**: Preserves a narrower `@tools/core`, but forces **Tools** to either duplicate tables (which already caused **Invoice** vs. **Resume** WinAnsi warning drift) or duck-type error shapes across dynamic `import()` seams.
- **Allow cross-Engine or static Tool→Engine subpath imports**: Breaks ADR-0003's clean unidirectional **Engine** isolation and risks leaking heavy vendor manifests into **Tool** entry chunks.

## Consequences

- Zero-dependency, **Shell**-excluded domain primitives shared synchronously across **Tools** and **Engines** (`png-metadata.ts`, `winansi.ts`, `pdf-error.ts`) live in `@tools/core` and are re-exported by their respective **Engines** where convenient.
- Keep all heavy vendor codecs (`@cantoo/pdf-lib`, `pdfjs-dist`, `@jsquash/*`), canvas clamping, and worker orchestration strictly inside `packages/engines/*`.
- Never add these modules to `EXCLUDED_CORE_MODULES_RE` or import them from **Shell** routes (`/`, `/about`, `app.js`).
