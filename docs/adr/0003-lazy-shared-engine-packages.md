---
status: accepted
---

# Lazy shared `packages/engines/*` layer for cross-Tool capabilities

`docs/SPEC.md` §4.2 forbids sibling `packages/tools/*` imports while `apps/web` imports `@tools/core` inside the `<= 45 KB gz` initial **Shell** budget (see [ADR-0001](0001-shell-budget-and-ui-primitives.md)). Expanding **amrf/Tools** post-v1 introduces 6–7 **Tools** that share non-trivial PDF geometry (`CropBox`/`/Rotate` coordinate inversion, `pdfjs-dist` worker lifecycle, `@cantoo/pdf-lib` Info/XMP stripping, selective page flattening, signature stamping) and image codec workers (`@jsquash/*`, canvas clamping). We introduce a lazy-only internal **Engine** layer (`packages/engines/*`, e.g. `@tools/engine-pdf`, `@tools/engine-image`) that **Tools** load exclusively via dynamic `import()` per [ADR-0002](0002-pdf-on-demand-engine-chunking.md) and that `apps/web`, `@tools/ui`, and `@tools/core` are forbidden from importing.

## Considered Options

- **Subpath exports inside `@tools/core` (`@tools/core/pdf`, `@tools/core/image`)**: Keeps the 2-package shared layout, but mixes heavy vendor dependencies (`@cantoo/pdf-lib`, `pdfjs-dist`, `@jsquash/*`) into the **Shell**'s core package manifest and weakens static boundary enforcement.
- **Per-Tool duplication**: Avoids a new workspace tier, but duplicates subtle coordinate-inversion, worker-termination, and EXIF/XMP-stripping logic across 6+ **Tools**.

## Consequences

- **Unidirectional boundaries**: `packages/tools/*` may dynamically `import()` from `packages/engines/*`; `packages/engines/*` may depend only on `@tools/core` (zero UI, zero sibling `packages/tools/*`); `apps/web`, `@tools/ui`, and `@tools/core` never import `packages/engines/*`.
- **Clean rewrite seam**: Each **Engine** wraps heavy third-party libraries behind small domain-specific adapters so libraries tracked in [docs/HEAVY_RUNTIMES.md](../HEAVY_RUNTIMES.md) can be slimmed down or replaced with clean-room implementations without changing **Tool** UIs.
