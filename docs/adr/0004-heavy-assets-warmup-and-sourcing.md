---
status: accepted
---

# Two-tier offline warm-up and build-time SHA-256 sourcing for Heavy Assets

Post-v1 **Tools** such as `/bg` (`onnxruntime-web` single-threaded SIMD WASM + `u2netp` int8 model) and `/ocr` (`tesseract.js-core` LSTM WASM + `eng_fast.traineddata`) require multi-megabyte on-demand binaries that would turn `/about`'s one-click *"Download all tools for offline use"* into a surprise `20+ MB` mobile download and bloat git history if committed directly. We classify any **Tool** whose on-demand binary/model set exceeds **`2 MB` raw** as carrying **Heavy Assets**, split `offline-assets.json` into Standard **Tools** (default one-click warm-up) vs. opt-in **Heavy Assets** (explicit MB readout in `/about` and before first run in-**Tool**), enforce a **`<= 15 MB` raw** single-asset ceiling (ruling out `22–27 MB` JSEP/Asyncify ORT builds and staying safely under Cloudflare Pages' `25 MiB` per-file limit), and fetch non-npm binary weights (`.onnx`, `.traineddata`) at build time via a deterministic pinned-URL + SHA-256 script cached locally and in CI rather than committing them to git.

## Considered Options

- **Commit `.onnx` / `.traineddata` binaries to git (or Git LFS)**: Eliminates network fetches during CI builds, but permanently bloats clone sizes or adds Git LFS hosting friction.
- **Single all-in offline warm-up button**: Simpler `offline-assets.json`, but forces mobile cellular users who only want lightweight PDF/image **Tools** offline to download `15–25 MB` of ML/OCR weights.

## Consequences

- Runtime remains strictly `connect-src 'self'` with zero third-party model CDNs; Service Worker Cache Storage caches **Heavy Assets** lazily on first use (never in the `<= 150 KB gz` **Shell** precache and with zero `IndexedDB` writes).
- `scripts/check-bundle-budget.mjs` enforces the `<= 15 MB` raw per-asset cap, verifies every **Tool** exceeding `2 MB` raw of on-demand assets is classified in the Heavy tier of `offline-assets.json`, and prints an automated Heavy Runtime Ledger on every build.
- `/pdf-compress` (`qpdf-wasm`, `~1.38 MB` raw / `~550 KB` gz) stays under the `2 MB` raw cutoff in Standard warm-up; `/ocr` and `/bg` are classified as **Heavy Assets**.
- `offline-assets.json` uses a single canonical **v3** deduplicated asset-pool schema shared between build generation and runtime warm-up; any legacy cached v2 manifest in Cache Storage is treated as stale and refreshed when online.
