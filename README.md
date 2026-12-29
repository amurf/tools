# amrf/Tools

Private, local-only browser tools — **100% client-side, zero cloud, zero accounts, zero analytics, offline-ready, and MIT open source**.

Live at **[tools.amrf.dev](https://tools.amrf.dev)**.

## What's Inside (18 Stateless Tools)

Every **Tool** runs directly in your browser on a standalone route with no tool-switcher clutter, no ads, and no file uploads.

### PDF

| Route           | Tool                          | What it does                                                                                    |
| :-------------- | :---------------------------- | :---------------------------------------------------------------------------------------------- |
| `/pdf`          | **PDF Organizer & Redactor**  | Merge, reorder, rotate, split, strip Info/XMP metadata, and permanently rasterize-redact pages. |
| `/pdf-compress` | **PDF Size Compressor**       | Shrink PDFs losslessly (`qpdf-wasm`) or downsample images to hit portal upload limits.          |
| `/pdf-to-image` | **PDF to Image**              | Render PDF pages to PNG, JPEG, or WebP with batch ZIP export.                                   |
| `/pdf-to-md`    | **PDF to Markdown**           | Convert text-based PDFs into structured Markdown with headings and tables.                      |
| `/sign`         | **PDF Signer & Date Stamper** | Draw, type, or stamp ink signatures and dates onto PDF pages.                                   |
| `/fill`         | **PDF Form Filler**           | Fill AcroForm fields, type text, place checkmarks, and sign locally.                            |

### Documents & Text

| Route      | Tool                            | What it does                                                                                              |
| :--------- | :------------------------------ | :-------------------------------------------------------------------------------------------------------- |
| `/invoice` | **Invoice & Receipt Generator** | Build clean vector PDF invoices and receipts backed by portable JSON templates.                           |
| `/resume`  | **Resume / CV Builder**         | Author ATS-clean PDF resumes with local JSON export/import.                                               |
| `/ocr`     | **Image & PDF OCR**             | Extract English text from images and scanned PDFs locally (`tesseract.js-core` LSTM WASM + opt-in model). |

### Images & Photos

| Route       | Tool                                | What it does                                                                                     |
| :---------- | :---------------------------------- | :----------------------------------------------------------------------------------------------- |
| `/compress` | **Image Compress & Convert**        | Batch compress, resize, convert (JPEG/PNG/WebP), and strip EXIF/GPS metadata.                    |
| `/edit`     | **Image Editor & Redactor**         | Redact (box/blur/pixelate), annotate, crop, inspect EXIF, and losslessly strip photo metadata.   |
| `/passport` | **Passport & ID Photo Sheet Maker** | Frame passport/ID photos to country specs, hit KB limits, and tile 4×6 print sheets.             |
| `/stitch`   | **Screenshot Stitcher & ID Sheet**  | Stitch scrolling screenshots, photo grids, or front/back ID cards into one image or PDF.         |
| `/scan`     | **Document & Receipt Scanner**      | Perspective-dewarp document photos, clean shadows, and export multi-page PDFs.                   |
| `/bg`       | **Background Remover**              | Cut out portraits and objects to transparent PNG locally (`u2netp` ONNX model + opt-in runtime). |

### Video

| Route    | Tool                           | What it does                                                        |
| :------- | :----------------------------- | :------------------------------------------------------------------ |
| `/gif`   | **Video to GIF & Frames**      | Trim video clips into optimized GIFs or EXIF-free still frames.     |
| `/video` | **Video Trimmer & Compressor** | Trim, resize, mute, and compress MP4 clips with hardware WebCodecs. |

### Privacy & Security

| Route   | Tool              | What it does                                                                                                                                                                        |
| :------ | :---------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/lock` | **Secret Locker** | Encrypt text into `#fragment` links / armored blocks or lock `.enc` files using `AES-256-GCM` + `Argon2id` (`SLK1` v1; see [ADR-0005](docs/adr/0005-secret-locker-v1-envelope.md)). |

---

## How to Verify Zero-Cloud

You do not need to trust a marketing claim — you can verify **amrf/Tools** directly in under a minute:

1. **DevTools Network Tab**:
   - Open any Tool at `https://tools.amrf.dev/<tool>` and open **DevTools → Network**.
   - Drop or process a sensitive file. Once the Tool's static JS/WASM chunks load from `tools.amrf.dev` (`'self'`), **zero network requests leave the browser** — no uploads, no telemetry, no third-party CDNs, and no external fonts.
2. **Inspect Response Headers**:
   ```bash
   curl -sSI https://tools.amrf.dev
   ```
   Verify the enforced browser sandbox headers from [apps/web/public/_headers](apps/web/public/_headers):
   - `Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'`
   - `Cross-Origin-Opener-Policy: same-origin`
   - `Cross-Origin-Embedder-Policy: require-corp`
   - `Cross-Origin-Resource-Policy: same-origin`
   - `Referrer-Policy: no-referrer`
   - `X-Content-Type-Options: nosniff`
3. **Zero Browser Storage Writes**:
   - Open **DevTools → Application** (or **Storage**). `localStorage`, `sessionStorage`, and `IndexedDB` remain completely empty across all routes. Only Cache Storage is used by the Service Worker for static app/WASM/model assets.
4. **Airplane Mode / Offline Test**:
   - Visit `https://tools.amrf.dev/about` and click **Download all tools for offline use** (or opt into individual Heavy Asset tools like `/ocr` and `/bg`).
   - Disconnect Wi-Fi / enable Airplane Mode, reload, and run the Tools end-to-end offline.

---

## Self-Hosting & Local Development

**amrf/Tools** builds to 100% pure static files (`apps/web/dist`) with zero backend or SSR runtime.

### Prerequisites

- **Node.js `>= 22`**
- **pnpm `10`**

### Commands

```bash
pnpm install
pnpm dev              # Start local Vite dev server
pnpm build            # Fetch SHA-256-verified heavy models + build static vite-ssg site
pnpm preview          # Serve apps/web/dist locally with real _headers rules
pnpm verify:fast      # Format, lint, typecheck, unit tests, boundary/CSP/license gates
pnpm verify           # Full gate: verify:fast + build + bundle budgets + Playwright E2E
```

### Deploying to Static Hosting

Deploy `apps/web/dist` to Cloudflare Pages (which reads [apps/web/public/_headers](apps/web/public/_headers) automatically) or any static file host configured with the same CSP/COOP/COEP/CORP headers and `404.html` fallback.

---

## Architecture & Budgets

- **Pure-static Vue 3 + TypeScript + `vite-ssg` + Workbox PWA** in a unidirectional `pnpm` monorepo (`apps/web`, `packages/ui`, `packages/core`, `packages/engines/*`, `packages/tools/*`).
- **CI-enforced budgets** (`pnpm check:bundle`):
  - Initial **Shell** payload: `<= 80 KB gz` total (`<= 45 KB gz` JS+CSS + `<= 35 KB` self-hosted variable `Geist` font).
  - Per-**Tool** lazy JS chunk graph: `<= 200 KB gz`.
  - Ephemeral single-threaded Web Workers (`concurrency = 1`, terminated immediately on completion/cancel/navigation; zero `SharedArrayBuffer`).
- **Permissive-only dependencies** (`pnpm check:licenses`): MIT, Apache-2.0, BSD, ISC, MPL-2.0, and SIL OFL-1.1 (fonts) — zero GPL/LGPL/AGPL packages.

See [docs/SPEC.md](docs/SPEC.md), [docs/DESIGN.md](docs/DESIGN.md), [docs/HEAVY_RUNTIMES.md](docs/HEAVY_RUNTIMES.md), [GLOSSARY.md](GLOSSARY.md), and [docs/adr/](docs/adr/) for full architectural details.

---

## License & Support

- **License**: [MIT](LICENSE)
- **Third-Party Notices**: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
- **Security**: [SECURITY.md](SECURITY.md)
- **Contributing**: [CONTRIBUTING.md](CONTRIBUTING.md)
- **Support**: Free and ad-free forever. Optional sponsorship via [GitHub Sponsors](https://github.com/sponsors/amurf).
