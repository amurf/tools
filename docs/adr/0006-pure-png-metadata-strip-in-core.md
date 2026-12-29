---
status: accepted
---

# Pure PNG metadata stripping in `@suite/core` to preserve ADR-0003's zero cross-Engine rule

Safari/WebKit ImageIO can inject `eXIf` chunks into `canvas.toBlob('image/png')`, violating the **Suite**'s zero-metadata export invariant whenever a **Tool** or **Engine** encodes PNGs from `<canvas>`. Both `@suite/engine-image` and `@suite/engine-pdf` (`signature-stamps.ts`) encode PNGs, yet [ADR-0003](0003-lazy-shared-engine-packages.md) forbids cross-**Engine** imports (`engine-pdf` cannot depend on `engine-image`). We place the small, zero-dependency pure PNG metadata-chunk stripper (`stripPngMetadata`) in `@suite/core` so both **Engines** uphold metadata-free PNG output without cross-**Engine** coupling or duplicating binary chunk parsing, while image decode/clamp/codec orchestration stays in `@suite/engine-image`.

## Considered Options

- **Keep PNG metadata stripping exclusively inside `@suite/engine-image` and allow `engine-pdf` to import `engine-image`**: Breaks ADR-0003's strict unidirectional **Engine** isolation and couples PDF-only **Tools** to image codec manifests.
- **Duplicate PNG chunk filtering inside `@suite/engine-pdf`**: Avoids touching `@suite/core`, but duplicates binary CRC/chunk-parsing logic across two **Engines** that must stay byte-for-byte consistent.

## Consequences

- `@suite/core` hosts only the tiny, dependency-free `stripPngMetadata` buffer filter (tree-shaken out of the **Shell** `<= 45 KB gz` budget); all canvas clamping, JPEG/WebP codecs, and `encodeCleanImage` remain inside `@suite/engine-image`.
- Every PNG produced from `<canvas>` inside `@suite/engine-image` and `@suite/engine-pdf` passes through `stripPngMetadata` unconditionally.
