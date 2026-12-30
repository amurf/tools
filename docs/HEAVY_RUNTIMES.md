# Heavy Runtime Register & Clean-Room Rewrite Tracker

Living register of heavy third-party runtime libraries (`> 200 KB` raw on-demand chunks, WASM binaries, or model weights) used across **amrf/Tools**. Paired with the automated Heavy Runtime Ledger in [scripts/check-bundle-budget.mjs](../scripts/check-bundle-budget.mjs) and the lazy **Engine** adapter seam in [ADR-0003](adr/0003-lazy-shared-engine-packages.md).

**Goal**: Keep every **Tool** fast, lean, and solo-maintainable by measuring exact payloads on every build and tracking where narrow, permissive clean-room implementations or custom slim builds can replace bloated upstream dependencies over time.

## Budget & Classification Rules

- **Initial Shell**: `<= 85 KB gz` total (`<= 50 KB gz` JS+CSS + `<= 35 KB` variable WOFF2 font; see [ADR-0008](adr/0008-shell-budget-and-vue-ergonomics.md)).
- **Per-Tool lazy route chunk**: `<= 200 KB gz` (heavy engines/WASM loaded via dynamic `import()` inside ephemeral Workers per [ADR-0002](adr/0002-pdf-on-demand-engine-chunking.md)).
- **Heavy Asset threshold**: `> 2 MB` raw combined on-demand binary/model assets per **Tool** (excluded from default `/about` offline warm-up; explicit opt-in + MB readout per [ADR-0004](adr/0004-heavy-assets-warmup-and-sourcing.md)).
- **Single-asset hard ceiling**: `<= 15 MB` raw (Cloudflare Pages safety margin + bans `22–27 MB` JSEP/Asyncify builds).

---

## Shipped & Planned Heavy Runtimes

| Library | Status | License | Approx. Payload (Raw / Gz) | Owning Engine / Tools | What Subset We Actually Use | Rewrite / Slim-Down Feasibility |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `@cantoo/pdf-lib` | Shipped | `MIT` | `~239 KB` gz (on-demand JS) | `@tools/engine-pdf` (`/pdf`, `/scan`, `/passport`, `/fill`, `/sign`, `/invoice`, `/resume`, `/stitch`) | PDF object parsing, page copy/merge/rotate, Info/XMP strip, AcroForm read/write, simple vector text & image embedding | **Medium-High**: Clean-room writer for image-only PDFs (`/scan`, `/passport`, `/stitch`) is `< 300` LOC; full AcroForm + arbitrary PDF parser is harder—keep behind `@tools/engine-pdf` and evaluate tree-shaking/splitting writer-only paths first. |
| `pdfjs-dist` legacy build (main + worker) | Shipped | `Apache-2.0` | `488.24 KB` raw (`147.10 KB` gz) `pdf.mjs` + `1296.48 KB` raw (`386.71 KB` gz) `pdf.worker.min.mjs` | `@tools/engine-pdf` (`/pdf`, `/pdf-to-image`, `/pdf-to-md`, `/fill`, `/sign`, `/pdf-compress`, `/ocr`) | Page rendering to `<canvas>`, viewport/CropBox geometry, `getTextContent()` positional runs (legacy build avoids ES2025/ES2026 `Map.prototype.getOrInsertComputed` / `Uint8Array.prototype.toHex` crashes on Safari 17/18/iOS and older Chrome/Firefox) | **Low**: Full PDF rendering spec (fonts, CFF/TrueType, shading, ICC, JPEG2000/JBIG2) is massive; stay on upstream `pdfjs-dist` legacy build behind `@tools/engine-pdf`. |
| `@jsquash/{mozjpeg,oxipng,webp}` | Shipped | `Apache-2.0` / `MIT` | `~150–340 KB` raw per codec WASM | `@tools/engine-image` (`/compress`, `/pdf-to-image`, `/passport`) | Single-image encode/optimize in ephemeral Worker (WebP especially needed for Safari) | **Low-Medium**: Already lean per codec; only worth revisiting when Safari ships native `canvas.toBlob('image/webp')` encoding. |
| `@neslinesli93/qpdf-wasm` | Shipped | `ISC` | `1303.01 KB` raw (`439.12 KB` gz) | `/pdf-compress` | Object-stream compaction, unreferenced object GC, Flate stream recompression | **High**: Pure-TS PDF xref/object-stream + `CompressionStream('deflate')` structural compactor could cover 80%+ of lossless compaction in `< 20 KB` gz; shipped behind `qpdf-adapter.ts` ephemeral Worker adapter (`#41`), ready for a future pure-TS replacement benchmark. |
| `tesseract.js-core@6.1.2` (single LSTM WASM) + `eng_fast.traineddata` | Shipped (`#49`) | `Apache-2.0` | `2803.79 KB` raw (`1041.70 KB` gz) WASM + `4016.69 KB` raw (`1916.17 KB` gz) model (**Heavy Asset**, `6820.48 KB` raw total) | `/ocr` (`@tools/ocr`) | Single-threaded LSTM English recognition only via custom ephemeral Worker (`ocr.worker.ts`, zero `tesseract.js` wrapper, zero `IndexedDB`, zero `SharedArrayBuffer`) | **Medium**: Custom Emscripten build stripping unused lept/tess modules can trim WASM size; long-term alternative is a tiny quantized CRNN/SVTR ONNX text-recognition model if already shipping an inference kernel. |
| `onnxruntime-web@1.24.3` (single-threaded SIMD WASM) + `u2netp.onnx` | Shipped (`#48`) | `MIT` / `Apache-2.0` | `12,072.02 KB` (`11.79 MB`) raw / `3,083.94 KB` gz WASM + `4,467.64 KB` (`4.36 MB`) raw / `4,135.48 KB` gz model (**Heavy Asset**, each `<= 15 MB` cap) | `/bg` (`@tools/bg`) | Running a single static CNN graph (`u2netp` `320×320` FP32) inside an ephemeral single-threaded Worker (`numThreads = 1`, `proxy = false`, `wasmBinary` from `'self'`) — zero transformers, zero training, zero dynamic shapes | **Very High (top rewrite candidate)**: `onnxruntime-web` ships hundreds of unused ONNX operators (`11.79 MB` raw WASM) just to run ~10 standard CNN ops (`Conv`, `BatchNorm` fused, `Relu`, `MaxPool`, `Upsample`, `Concat`, `Sigmoid`). Wrapped behind `createBgInferenceRunner` adapter (`packages/tools/bg/src/bg-inference.ts`) so a custom operator-pruned ORT build or tiny purpose-built WebGPU/WASM CNN runner (`< 50 KB`!) can drop in and cut `/bg`'s runtime payload by **95%+**. |
| `mediabunny` (`1.66.8`) | Shipped (`#51`) | `MPL-2.0` | `782.86 KB` raw (`197.85 KB` gz) in lazy `video.worker` | `/video` | MP4/MOV/WebM demuxing + fast-start MP4 muxing feeding native WebCodecs (`VideoEncoder`/`AudioEncoder`) inside an ephemeral Web Worker | **Medium**: Tree-shaken worker payload stays under `200 KB` gz and well under the `2 MB` Heavy Asset threshold (stays in Standard offline warm-up); kept behind `video-engine.ts` adapter seam if a narrower ISOBMFF-only muxer is ever needed. |

---

## Update Cadence

Whenever a PR adds, upgrades, slims down, or replaces a dependency listed above (or triggers a new `> 200 KB` raw entry in `scripts/check-bundle-budget.mjs`'s Heavy Runtime Ledger):
1. Record the measured raw and gzipped sizes from `pnpm check:bundle`.
2. Update the status and rewrite notes in this table.
