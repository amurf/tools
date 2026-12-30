# Third-Party Notices

**amrf/Tools** is licensed under the [MIT License](LICENSE). To keep the initial Shell bundle within its strict `<= 80 KB gz` performance budget, production JavaScript bundles strip inline license banners (`comments: { legal: false }` in `apps/web/vite.config.ts`). This file provides full attribution, SPDX license identifiers, and upstream source links for all third-party runtime libraries, self-hosted fonts, WASM binaries, and machine-learning/OCR models redistributed in builds of **amrf/Tools**.

Every direct and transitive dependency is checked in CI against a strict permissive-only allowlist (`pnpm check:licenses`, [scripts/check-licenses.mjs](scripts/check-licenses.mjs)) that prohibits GPL, LGPL, and AGPL packages across all scopes.

---

## Direct Runtime Libraries & WASM Engines

| Package                   | Version   | License    | Upstream Source                             | Used By                                                                |
| :------------------------ | :-------- | :--------- | :------------------------------------------ | :--------------------------------------------------------------------- |
| `@cantoo/pdf-lib`         | `2.11.1`  | MIT        | https://github.com/cantoo-scribe/pdf-lib    | `@tools/engine-pdf`                                                    |
| `@jsquash/jpeg`           | `1.6.0`   | Apache-2.0 | https://github.com/jamsinclair/jSquash      | `@tools/engine-image`                                                  |
| `@jsquash/oxipng`         | `2.3.0`   | Apache-2.0 | https://github.com/jamsinclair/jSquash      | `@tools/engine-image`                                                  |
| `@jsquash/webp`           | `1.5.0`   | Apache-2.0 | https://github.com/jamsinclair/jSquash      | `@tools/engine-image`                                                  |
| `@neslinesli93/qpdf-wasm` | `0.3.1`   | ISC        | https://github.com/neslinesli93/qpdf-wasm   | `/pdf-compress`                                                        |
| `client-zip`              | `2.6.0`   | MIT        | https://github.com/Touffy/client-zip        | `/pdf`, `/pdf-compress`, `/pdf-to-image`, `/compress`, `/scan`, `/gif` |
| `exifr`                   | `7.1.3`   | MIT        | https://github.com/MikeKovarik/exifr        | `/edit`                                                                |
| `gifenc`                  | `1.0.3`   | MIT        | https://github.com/mattdesl/gifenc          | `/gif`                                                                 |
| `hash-wasm`               | `4.13.0`  | MIT        | https://github.com/Daninet/hash-wasm        | `/lock`                                                                |
| `mediabunny`              | `1.66.8`  | MPL-2.0    | https://github.com/Vanilagy/mediabunny      | `/video`                                                               |
| `onnxruntime-web`         | `1.24.3`  | MIT        | https://github.com/microsoft/onnxruntime    | `/bg`                                                                  |
| `pdfjs-dist`              | `6.5.438` | Apache-2.0 | https://github.com/mozilla/pdf.js           | `@tools/engine-pdf`                                                    |
| `tesseract.js-core`       | `6.1.2`   | Apache-2.0 | https://github.com/naptha/tesseract.js-core | `/ocr`                                                                 |
| `vue`                     | `3.5.48`  | MIT        | https://github.com/vuejs/core               | `@tools/web`, `@tools/ui`, Tools                                       |
| `vue-router`              | `4.6.5`   | MIT        | https://github.com/vuejs/router             | `@tools/web`                                                           |

### MPL-2.0 Source Availability Notice (`mediabunny`)

`mediabunny` is used unmodified under the Mozilla Public License 2.0 (MPL-2.0). Complete corresponding source code for `mediabunny` is available from its upstream repository at https://github.com/Vanilagy/mediabunny.

### Apache-2.0 Notices

Packages licensed under the Apache License, Version 2.0 (`pdfjs-dist`, `@jsquash/*`, `tesseract.js-core`, `wasm-feature-detect`, `flatbuffers`, `long`, and the Heavy Assets listed below) are redistributed under the terms of https://www.apache.org/licenses/LICENSE-2.0.

---

## Self-Hosted Font Assets

| Package / Asset                                           | Version | License     | Upstream Source                                                                                  |
| :-------------------------------------------------------- | :------ | :---------- | :----------------------------------------------------------------------------------------------- |
| `@fontsource-variable/geist` (Geist Variable Latin WOFF2) | `5.3.1` | SIL OFL-1.1 | https://github.com/fontsource/font-files (Geist by Vercel: https://github.com/vercel/geist-font) |

The Geist typeface is redistributed unmodified under the SIL Open Font License 1.1 (https://openfontlicense.org/).

---

## On-Demand Heavy Assets (Pinned & SHA-256 Verified at Build Time)

Listed in [scripts/heavy-assets.manifest.json](scripts/heavy-assets.manifest.json):

| Asset                                                                 | Tool   | License    | Upstream Source                                                    |
| :-------------------------------------------------------------------- | :----- | :--------- | :----------------------------------------------------------------- |
| `u2netp.onnx` (U²-Net-P background segmentation model)                | `/bg`  | Apache-2.0 | https://github.com/danielgatis/rembg (U²-Net by Xuebin Qin et al.) |
| `eng_fast.traineddata` (Tesseract `tessdata_fast` English LSTM model) | `/ocr` | Apache-2.0 | https://github.com/tesseract-ocr/tessdata_fast                     |
