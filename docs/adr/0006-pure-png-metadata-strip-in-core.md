---
status: superseded by ADR-0010
---

# Pure PNG metadata stripping in `@tools/core` to preserve ADR-0003's zero cross-Engine rule

Safari/WebKit ImageIO can inject `eXIf` chunks into `canvas.toBlob('image/png')`, violating **amrf/Tools**' zero-metadata export invariant whenever a **Tool** or **Engine** encodes PNGs from `<canvas>`. Both `@tools/engine-image` and `@tools/engine-pdf` (`signature-stamps.ts`) encode PNGs, yet [ADR-0003](0003-lazy-shared-engine-packages.md) forbids cross-**Engine** imports (`engine-pdf` cannot depend on `engine-image`). We place the small, zero-dependency pure PNG metadata-chunk stripper (`stripPngMetadata`) in `@tools/core` so both **Engines** uphold metadata-free PNG output without cross-**Engine** coupling or duplicating binary chunk parsing, while image decode/clamp/codec orchestration stays in `@tools/engine-image`.

## Considered Options

- **Keep PNG metadata stripping exclusively inside `@tools/engine-image` and allow `engine-pdf` to import `engine-image`**: Breaks ADR-0003's strict unidirectional **Engine** isolation and couples PDF-only **Tools** to image codec manifests.
- **Duplicate PNG chunk filtering inside `@tools/engine-pdf`**: Avoids touching `@tools/core`, but duplicates binary CRC/chunk-parsing logic across two **Engines** that must stay byte-for-byte consistent.

## Consequences

- `@tools/core` hosts only the tiny, dependency-free `stripPngMetadata` buffer filter (tree-shaken out of the **Shell** `<= 45 KB gz` budget); all canvas clamping, JPEG/WebP codecs, and `encodeCleanImage` remain inside `@tools/engine-image`.
- Every PNG produced from `<canvas>` inside `@tools/engine-image` and `@tools/engine-pdf` passes through `stripPngMetadata` unconditionally.
