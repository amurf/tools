# Product & Architecture Spec: amrf/Tools (v1)

> **Status**: v1.0.0 OSS release specification (MIT open-source, 18 Stateless Tools)
> **Domain Vocabulary**: Canonical terms (**amrf/Tools**, **Shell**, **Tool**, **Workbench**, **Stateless Tool**, **Stateful Tool**, **Tool Category**, **Engine**, **Heavy Asset**) are defined in [GLOSSARY.md](../GLOSSARY.md).
> **Brand & Origin**: Publicly branded **amrf/Tools** on `tools.amrf.dev`, source at `https://github.com/amurf/tools`.

---

## 1. Product Positioning, Audience & Trust Promise

### 1.1 Archetype & Primary Audience
- **Archetype**: A cohesive, free, open-source, zero-cloud home for quick, useful, everyday single-purpose **Tools** on a single origin (`tools.amrf.dev/<tool>`). Each **Tool** feels like a calm, independent web app while sharing one unmistakable minimalist signature style and whisper-quiet **Shell**.
- **Primary Audience**: Everyday web users and tech-savvy generalists on both desktop and mobile who want fast, clean, private alternatives to ad-riddled, paywalled, or clunky single-purpose utility sites.
- **Discovery & Retention Model**: **Tool**-first discovery (clean standalone routes capturing search and direct word-of-mouth links), **amrf/Tools**-level retention (direct `/` discovery and offline PWA install convert one-off visitors into repeat users).

### 1.2 Tool Inclusion Bar
Every **Tool** added to **amrf/Tools** must satisfy all four criteria:
1. **One clear job**: Usable in seconds with zero onboarding or cluttered settings.
2. **Noticeable craft upgrade**: Faster, calmer, cleaner, ad-free, and genuinely ergonomic on mobile compared to typical web search results.
3. **100% local & zero-account**: Runs entirely client-side with a silent network tab during normal operation.
4. **Lightweight & solo-maintainable**: Fits a solo builder's cadence, reuses shared **Shell** primitives, and loads quickly without heavy runtimes or backends.

### 1.3 Trust & Transparency Posture
- **Calm default workspace**: Zero privacy banners, zero live `0 B uploaded` counters, and zero donation nags. Display only a whisper-quiet static cue (`Local · Open Source · About`) plus a subtle helper line inside empty dropzones/inputs (*"Stays on your device"*).
- **Concise `/about` Transparency Sheet** (three plainspoken sections):
  1. **How it's private**: 100% client-side, enforced by a strict zero-egress Content Security Policy; independently verifiable by opening DevTools Network tab or toggling Airplane Mode.
  2. **Open source**: GitHub repository URL, **MIT** license, and manual scrubbed diagnostics / bug-report trigger.
  3. **Support**: One understated, zero-pressure GitHub Sponsors link.

### 1.4 Standing Constraints
- **100% Stateless Tools & zero `localStorage` writes in v1**: Every **Tool** transforms local input into local output and starts clean with sensible defaults on each visit. No `localStorage`, `sessionStorage`, or `IndexedDB` writes in v1 (reconciling earlier notes; Cache Storage is used strictly by the Service Worker for static app/WASM assets).
- **Zero telemetry & manual diagnostics only**: Silent network tab during normal use; zero analytics, zero remote font/CDN calls, and zero automated crash-reporting SDKs.
- **Evergreen browsers**: Modern Chrome, Firefox, and Safari (last 2 major versions) on desktop and mobile (iOS Safari, Android Chrome). Post-v1 **Tools** gated on hardware WebCodecs (such as `/video`) must use runtime feature detection and honest graceful degradation (e.g. mute/video-only export if `AudioEncoder` is absent, and a calm unsupported notice on Firefox for Android) rather than falling back to `ffmpeg.wasm`.
- **Permissive-only dependencies**: MIT, Apache-2.0, BSD, ISC, and MPL-2.0 for runtime code (with SIL OFL-1.1 permitted strictly for self-hosted font assets, and standard permissive/data licenses permitted in dev-only tooling). Strictly ban AGPL, GPL, and LGPL dependencies across all scopes in v1.

---

## 2. V1 Tool Lineup & Per-Tool Specifications

v1.0.0 ships **18 Stateless Tools** across five **Tool Categories** on a zero-`SharedArrayBuffer` execution stack: **Native Browser APIs (`0 KB`) → Lightweight JS → Lazy Single-Threaded WASM / ONNX in ephemeral Web Workers** (see [docs/HEAVY_RUNTIMES.md](HEAVY_RUNTIMES.md) for measured payloads and [ADR-0003](adr/0003-lazy-shared-engine-packages.md) / [ADR-0004](adr/0004-heavy-assets-warmup-and-sourcing.md) for shared **Engines** and opt-in **Heavy Assets**).

| Route | Tool | Category | Core Job | Execution Stack | Heavy Asset? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/pdf` | **PDF Organizer & Redactor** | PDF | Merge, reorder, rotate, split, metadata-strip, and true rasterized redact | `@tools/engine-pdf` (`@cantoo/pdf-lib`, lazy `pdfjs-dist` Worker), native Canvas, `client-zip` | No |
| `/pdf-compress` | **PDF Size Compressor** | PDF | Lossless structural compaction or image downsampling for portal caps | `@tools/engine-pdf` + lazy `@neslinesli93/qpdf-wasm` Worker + `client-zip` | No |
| `/pdf-to-image` | **PDF to Image** | PDF | Render PDF pages to PNG, JPEG, or WebP with ZIP export | `@tools/engine-pdf` + `@tools/engine-image` + `client-zip` | No |
| `/pdf-to-md` | **PDF to Markdown** | PDF | Convert text-based PDFs into structured Markdown with headings and tables | `@tools/engine-pdf` (`pdfjs-dist` positional text runs) | No |
| `/sign` | **PDF Signer & Date Stamper** | PDF | Draw, type, or stamp ink signatures and dates onto PDFs | `@tools/engine-pdf` + native Canvas | No |
| `/fill` | **PDF Form Filler** | PDF | Fill AcroForm fields, type text, place checkmarks, and sign | `@tools/engine-pdf` + native Canvas | No |
| `/invoice` | **Invoice & Receipt Generator** | Documents & Text | Build vector PDF invoices and receipts with portable JSON templates | `@tools/engine-pdf` | No |
| `/resume` | **Resume / CV Builder** | Documents & Text | Author ATS-clean PDF resumes with portable JSON files | `@tools/engine-pdf` | No |
| `/ocr` | **Image & PDF OCR** | Documents & Text | Extract English text from images and scanned PDFs locally | Lazy `tesseract.js-core` LSTM WASM + `eng_fast.traineddata` + `@tools/engine-pdf` | Yes (~6.8 MB raw) |
| `/compress` | **Image Compress & Convert** | Images & Photos | Batch optimize, resize, format-convert, and strip EXIF | Native Canvas + `@tools/engine-image` (`@jsquash/{jpeg,oxipng,webp}`) + `client-zip` | No |
| `/edit` | **Image Editor & Redactor** | Images & Photos | Screenshot crop/redact/markup + EXIF inspect/strip | Native Canvas, lazy `exifr`, `< 3 KB` lossless binary EXIF/XMP/PNG stripper | No |
| `/passport` | **Passport & ID Photo Sheet Maker** | Images & Photos | Frame passport/ID photos, hit KB caps, and tile 4×6 sheets | Native Canvas + `@tools/engine-image` + `@tools/engine-pdf` | No |
| `/stitch` | **Screenshot Stitcher & ID Sheet** | Images & Photos | Stitch scrolling screenshots, photo grids, or ID sheets | Native Canvas + `@tools/engine-pdf` | No |
| `/scan` | **Document & Receipt Scanner** | Images & Photos | Perspective-dewarp document photos, clean shadows, and export PDFs | Native Canvas + `@tools/engine-pdf` + `client-zip` | No |
| `/bg` | **Background Remover** | Images & Photos | Cut out portraits and objects to transparent PNG | Lazy single-threaded `onnxruntime-web` SIMD WASM + `u2netp.onnx` | Yes (~16.5 MB raw) |
| `/gif` | **Video to GIF & Frames** | Video | Trim clips into GIFs or EXIF-free still frames | Native `<video>` + Canvas + lazy `gifenc` + `client-zip` | No |
| `/video` | **Video Trimmer & Compressor** | Video | Trim, resize, mute, and compress MP4 clips | Hardware WebCodecs + lazy `mediabunny` ephemeral Worker (graceful fallback) | No |
| `/lock` | **Secret Locker** | Privacy & Security | Passphrase-encrypted `#fragment` text links, armored blocks & `.enc` files | Native Web Crypto (`AES-256-GCM`), `CompressionStream`, lazy `hash-wasm` Argon2id Worker | No |

### 2.1 PDF Organizer & Redactor (`/pdf`)
- **Input**: 1+ local `.pdf` files, plus optional JPEG/PNG images appended as pages.
- **Transform**:
  - Visual thumbnail grid with drag-reorder on desktop and touch-friendly move controls on mobile.
  - Per-page rotate 90°, delete, and select-to-split/extract into new PDF(s).
  - **Redact mode**: Draw solid black boxes on any page; on export, redacted pages are **rasterized & flattened** to permanently destroy underlying text and vector objects (plus an optional *"Flatten all pages"* toggle).
  - **Strip PDF Info + XMP metadata** enabled by default.
- **Preview & Export**: Lazy sequential thumbnail rendering (`concurrency = 1`, thumbnails `<= 0.5 MP`, immediate `canvas.width = 0; height = 0` release). Export single `.pdf` (or `.zip` via `client-zip` when splitting into multiple files) via `<a download>` / `navigator.share({ files })`.
- **Explicit `/pdf` non-goals**: No PDF text editing, PDF password encryption (use `/lock`), or password cracking. Dedicated sibling **Tools** handle form filling (`/fill`), signing (`/sign`), OCR (`/ocr`), and structural compression (`/pdf-compress`).

### 2.2 Image Compress & Convert (`/compress`)
- **Input**: Single or batch local images (`JPEG`, `PNG`, `WebP`, plus static decode of browser-supported inputs; on iOS Safari, specifying `image/jpeg,image/png,image/webp` triggers native HEIC-to-JPEG conversion on pick).
- **Transform**:
  - Output format (`Keep original`, `JPEG`, `PNG`, `WebP`), quality presets (*Small / Balanced / High* + fine slider), optional aspect-locked max width/height resize, and automatic EXIF/GPS stripping on export.
  - Sequential processing (`concurrency = 1`) inside an ephemeral Web Worker terminated immediately on batch completion or cancellation.
  - Route WebP encoding through `@jsquash/webp` (Safari's `canvas.toBlob('image/webp')` silently falls back to `image/png`; always check `blob.type` defensively).
- **Preview & Export**: Live before/after byte savings + visual split / hold-to-compare preview for the active image; individual download/share or **Download All (.zip)** via `client-zip`.
- **Explicit v1 non-goals**: No animated GIF/WebP preservation, no LGPL `HEIC/HEIF` WASM decoder (`libheif-js`/`heic2any`), no AVIF encoding, and no filters or cropping.

### 2.3 Image Editor & Redactor (`/edit`)
- **Input**: Paste from clipboard (`Cmd/Ctrl+V`), drag-and-drop, or pick a single local image (`PNG`, `JPEG`, `WebP`). Strictly edits an existing image.
- **Transform**:
  - **Redact**: Solid box, blur, or pixelate over sensitive regions.
  - **Quick markup**: Rectangle/ellipse outline, arrow/line, and plain text label with a small curated color/thickness selector.
  - **Trim**: Crop, rotate 90°, flip horizontal/vertical, plus Undo/Redo.
  - **Privacy**: Inspect detected EXIF/GPS metadata on loaded photos via lazy `exifr` (~14 KB gz) and strip all metadata on export. If the user strips metadata with zero visual edits, run the `< 3 KB` in-house lossless binary EXIF/XMP/PNG chunk stripper directly on the file bytes (preserving full original resolution and bypassing Canvas pixel limits).
- **Preview & Export**: Live single-image canvas; 1-click Copy to clipboard, PNG/JPEG download, or mobile `navigator.share({ files })`.
- **Explicit v1 non-goals**: No blank-canvas drawing/sketching mode, no freehand art brushes/eraser/paint-bucket, no layers, no blend modes, no filters/color grading, and no background removal.

### 2.4 Secret Locker (`/lock`)
- **Input & Modes**:
  - **Lock Text → Shareable Link**: Secret text + passphrase (with 1-click local memorable passphrase generator) → `tools.amrf.dev/lock#<payload>` (browsers never transmit `#fragment` over HTTP). Recommended `<= 4 KB` plaintext for messaging-safe URLs; automatically switches to a copyable armored text block above 4 KB.
  - **Lock File → `.enc` File**: Any local file + passphrase → downloads `<name>.enc` with the original filename encrypted inside the authenticated payload.
  - **Auto-Unlock**: Opening a `#payload` link, pasting an armored block, or dropping a `.enc` file lands directly on the passphrase-unlock view with auto-focused passphrase input.
- **Cryptographic Envelope (Permanently Stable Once Launched)**:
  - Versioned binary header (`version = 1`) carrying Argon2id parameters (`memory`, `iterations`, `parallelism`), 16-byte CSPRNG salt, 12-byte CSPRNG IV, and `AES-256-GCM` ciphertext + auth tag over `deflate-raw` compressed payload (including original filename metadata for `.enc` files).
  - Key derivation via lazy `hash-wasm` Argon2id (~11 KB gz WASM) inside an ephemeral Web Worker terminated immediately after deriving the key.
  - URL `#fragment` encodes the binary envelope as URL-safe Base64 (`base64url`, no padding). Once `v1.0.0` launches, `/lock#<payload>` decoding for `version = 1` must remain backwards-compatible indefinitely.
- **Preview & Export**: 1-click copy link or decrypted text, quick *"Clear / Wipe"* button (clears reactive state + URL fragment via `history.replaceState`), and download/share for decrypted files.
- **Explicit v1 non-goals**: No burn-after-reading / server-enforced expiry, no passwordless "key embedded in URL" links, no PGP/public-key management, and no multi-secret vault.

### 2.5 Deferred Post-v1.0.0 Candidates (v1.1+)
- Open backlog proposals are tracked transparently in GitHub Issues (`amurf/tools#18`–`#76`, including Static QR Code Maker `/qr`, File Checksum Verifier `/hash`, and Audio/Text **Tools**).

*(Note: Once `v1.0.0` launches, all 18 shipped routes and `/lock`'s `SLK1` v1 envelope—documented in [ADR-0005](adr/0005-secret-locker-v1-envelope.md)—are permanently stable commitments.)*

---

## 3. Shared Shell UX, Mobile Ergonomics & Design System

### 3.1 Zero-Enterprise-Chrome Navigation
- **No Tool switcher, sidebar, or cross-Tool command palette**: Each **Tool** presents as an independent, focused single-purpose web app.
- **Root Index (`/`)**: Minimalist Command Index (`max-w-3xl`)—**amrf/Tools** name, one crisp positioning sentence, sticky instant search input (`/` or `⌘/Ctrl + K`, `↑`/`↓`, `↵`, `Esc`) with zero inline category pill chrome, compact single-line hairline rows grouped under static **Tool Categories** (*PDF*, *Documents & Text*, *Images & Photos*, *Video*, and *Privacy & Security*, scaling cleanly to 100+ **Tools** while keeping index-only copy out of `app.js`), and quiet footer. Zero marketing hero blocks or promo cards.
- **Inside a Tool (`tools.amrf.dev/<tool>`)**:
  - **Top row**: Zero navigation chrome or back-arrow header links so each **Tool** feels genuinely independent; surface only, strictly when applicable, a conditional `Offline · Ready` or `Update available · Reload` pill in the top-right corner (invisible while online and up-to-date).
  - **Bottom cue**: Quiet static `Local · Open Source · About` cue tucked unobtrusively below the workspace without competing with sticky mobile action bars.

### 3.2 Visual Identity, Tokens & Typography
- **Aesthetic ("Monochrome shadcn / Linear Craft, Zero AI Slop")**:
  - Neutral zinc/slate monochrome palette, flat surfaces, crisp `1px` hairline borders, subtle elevation. Strictly ban purple/indigo gradients, glow effects, glassmorphism, decorative sparkle/emoji badges, and per-**Tool** rainbow accent colors.
  - High-contrast primary actions (near-black in light mode, near-white in dark mode). Functional semantic colors **only** where informative: destructive red, success green (byte savings / copied state), warning amber (mobile file-size guardrails).
- **Automatic Light/Dark only**: Follow OS `prefers-color-scheme` via `color-scheme: light dark` and semantic CSS custom properties (`#FAFAFA` / `#FFFFFF` light canvas; `#0E0F11` / `#16181D` dark canvas—no harsh pure `#000`). Zero manual theme toggle and zero persisted theme state.
- **Typography**: Bundle **one tiny self-hosted Latin-subset variable sans-serif font** (`Inter` or `Geist`, `<= 35 KB` WOFF2, precached by the Service Worker, zero third-party font CDNs) paired with native system monospace (`ui-monospace`) for file sizes, byte deltas, dimensions, passphrases, and EXIF metadata.
- **Ergonomics & Motion**:
  - Generous idle whitespace; tight purposeful workbench controls; `>= 44×44px` minimum mobile touch targets; WCAG AA contrast in both themes.
  - Crisp `120–150ms` ease-out transitions honoring `prefers-reduced-motion`, `:focus-visible` rings, copy checkmark morphs, and `100dvh` + `env(safe-area-inset-*)` mobile viewport safety.

### 3.3 Two-Stage Workspace, Keyboard UX & Exit Cleanup
- **Stage 1 (Idle / Entry)**: Centered focal dropzone/input with **Tool** title, 1-line job description, accepted formats, and *"Stays on your device"* note—zero sliders or toolbars until input arrives (except **Secret Locker**, whose Lock/Unlock card is active immediately).
- **Stage 2 (Active Workbench)**:
  - **Desktop**: Main canvas/grid stage + `1px`-bordered collapsible side inspector (`280–320px`) or minimal contextual toolbar.
  - **Mobile**: `100dvh` stage + sticky thumb-reachable bottom action/export bar + swipe-dismissible bottom sheet for secondary controls.
- **Linear-Grade In-Tool Keyboard UX (Desktop)**:
  - Universal input-safe hotkeys: `Cmd/Ctrl+V` (paste), `Cmd/Ctrl+S` (export/download), `Cmd/Ctrl+C` (copy result when no text is selected), `Cmd/Ctrl+Z` / `Cmd+Shift+Z` (undo/redo), `Esc` (cancel mode / close sheet / deselect).
  - Fast per-**Tool** single-key actions (`R` rotate, `B` redact box, `C` crop, `A` arrow, `T` text, `←`/`→` pages, `Space` hold-to-compare).
  - Styled `<kbd>` badges in hover tooltips + `?` toggling a minimal monochrome **Shortcuts popover** scoped to the active **Tool** (hidden on touch devices), plus full `Tab`/`Arrow`/`Enter` navigation.
- **Exit Cleanup**: Navigating away from a **Tool** or closing/reloading immediately unmounts the **Tool**, terminates active Web Workers, and revokes all `ObjectURL`s (prompting *"Discard unsaved changes?"* only when unexported edits exist).

### 3.4 Shared UI Kit (9 Strict Monochrome Primitives in `packages/ui`)
*(Implemented with native `<dialog>` and pure-CSS positioning instead of `reka-ui` or `@floating-ui/dom` to stay within the `<= 50 KB gz` Shell JS+CSS budget and keep lazy Tool payloads lean; see [ADR-0001](adr/0001-shell-budget-and-ui-primitives.md) and [ADR-0009](adr/0009-shell-budget-and-vue-ergonomics.md).)*
1. **Dropzone / File Intake**: Centered idle dropzone, full-window drag-over veil, `<input type="file">`, and clipboard paste.
2. **Action / Export Bar**: `<a download>`, feature-detected mobile `navigator.share({ files })`, 1-click Copy (with checkmark morph), and Clear/Reset.
3. **Inspector / Bottom Sheet**: `1px`-bordered desktop side panel / swipe-dismissible mobile `<dialog>` bottom sheet.
4. **Core Controls**: Monochrome Button (`primary`, `outline`, `ghost`, `destructive`), Segmented Control, Slider, Switch/Checkbox, and Text/Passphrase Input.
5. **Processing & Guardrail Strip**: Progress bar + immediate **Cancel** (terminates Worker) and inline amber file-size warning with *"Continue anyway"*.
6. **Stage & Preview Frame**: Neutral transparency/paper backdrop, zoom/pan wrapper, and split / hold-to-compare mode.
7. **Toast & Scrubbed Error Banner**: Ephemeral confirmation toasts + manual error banner exposing **"Copy debug info"** and **"Report on GitHub"**.
8. **`/about` Transparency Sheet**: 3-part transparency proof, manual diagnostics trigger, 1-click *"Download all tools for offline use"* button, quiet Safari 7-day Home Screen tip, understated GitHub Sponsors link, and optional Chromium `beforeinstallprompt` Install button (never auto-popping).
9. **Keyboard Shortcut & `<kbd>` Tooltip Helper**: Input-safe shortcut registry, `<kbd>` tooltips, and `?` popover.

### 3.5 Hard Anti-Scope-Creep Shell Boundaries
- **Shell owns**: Automatic light/dark CSS tokens, self-hosted variable font, the 9 primitives, quiet `Local · Open Source · About` cue, `/about`, conditional offline/update pill, scrubbed diagnostics helper, and `100dvh` safe-area layout.
- **Shell strictly forbids**: Tool-switcher chrome, header back-arrow links, sidebars, cross-**Tool** command palettes, manual theme toggles, cross-**Tool** data passing, global settings pages, promotional banners, or eager-loading any **Tool**'s JS/WASM/Worker code.

---

## 4. Technical Architecture, Monorepo & Static Hosting

### 4.1 Pure-Static Build & Routing (`vite-ssg`)
- **Stack**: **Vue 3 + TypeScript + `vue-router` + Vite + `vite-ssg`** deployed as 100% pure static files to **Cloudflare Pages** (zero runtime SSR, zero Nuxt/Nitro overhead).
- **Zero inline `<script>` guarantee**:
  - Strip empty `window.__INITIAL_STATE__` via `vite-ssg`'s `transformState` / `onPageRendered` hook so pre-rendered HTML contains zero inline `<script>` blocks.
  - Configure `vite-plugin-pwa` with `injectRegister: false` and register `/sw.js` natively from bundled JS (`apps/web/src/pwa.ts`).
- **Canonical Static Routes**: Pre-rendered from `TOOLS_ROUTES` in `@tools/core` (`/`, `/about`, and every registered **Tool** route).

### 4.2 Monorepo Layout (`pnpm` Workspaces)
Direct TypeScript/Vue source exports (`"./src/index.ts"` compiled by `apps/web`'s Vite build—zero intermediate package build step, instant HMR, clean `new URL(..., import.meta.url)` Worker/WASM asset bundling):

```text
/
├── apps/
│   └── web/                    # Vite + vite-ssg + vite-plugin-pwa entry, lazy routes, public/_headers, PWA manifest/icons
├── packages/
│   ├── ui/                     # Tailwind CSS v4 (@theme tokens), self-hosted WOFF2 font, Shell layout, 9 primitives
│   ├── core/                   # Zero-UI Shell-safe utilities: ephemeral Worker runner, lazy WASM loader, file I/O + ObjectURL registry, diagnostics builder
│   ├── engines/                # Lazy-only shared Engines (e.g. @tools/engine-pdf, @tools/engine-image; ADR-0003)
│   └── tools/
│       ├── pdf/                # /pdf (@tools/pdf)
│       ├── image-compress/     # /compress (@tools/image-compress)
│       ├── image-edit/         # /edit (@tools/image-edit)
│       └── secret-locker/      # /lock (@tools/secret-locker)
├── docs/
│   └── SPEC.md                 # This specification
└── GLOSSARY.md                 # Canonical domain vocabulary
```

- **Unidirectional Dependency Boundaries** (enforced via `package.json` + Oxlint via Vite+):
  - `packages/tools/*` may depend only on `packages/ui`, `packages/core`, and dynamically imported `packages/engines/*` (never sibling `packages/tools/*` packages).
  - `packages/engines/*` may depend only on `packages/core` (zero UI, zero `packages/tools/*`; see [ADR-0003](adr/0003-lazy-shared-engine-packages.md)).
  - `packages/ui` and `packages/core` never import from `packages/tools/*` or `packages/engines/*`.
  - `apps/web` imports `packages/tools/*` exclusively via dynamic route `() => import(...)` and never imports `packages/engines/*`, so no **Tool** or **Engine** code enters the initial **Shell** chunk.

### 4.3 Offline PWA & Service Worker (`vite-plugin-pwa` / Workbox)
- **Update lifecycle**: `registerType: 'prompt'` + `injectRegister: false`. Surfaces the quiet `Update available · Reload` pill without ever force-reloading over active user work.
- **Lean precache (~100–150 KB)**: Precache only the **Shell** JS/CSS, self-hosted variable font, icons/manifest, and pre-rendered `/` and `/about` routes.
- **Lazy per-Tool runtime cache**: Content-hashed `/assets/*` JS chunks, Worker scripts, and `.wasm` binaries are cached on first use (`CacheFirst`).
- **Opt-in full offline warm-up & Heavy Asset split**: `/about` provides a 1-click *"Download all tools for offline use"* button that populates Cache Storage for Standard **Tools** (`<= 2 MB` raw on-demand assets per **Tool**). Post-v1 **Tools** carrying **Heavy Assets** (`> 2 MB` raw combined binary/model assets, e.g. `/ocr`, `/bg`) are separated in `offline-assets.json` into an explicit opt-in warm-up with transparent MB readouts, sourced at build time via pinned-URL + SHA-256 fetch, and capped at `<= 15 MB` raw per asset (see [ADR-0004](adr/0004-heavy-assets-warmup-and-sourcing.md)).

### 4.4 Scrubbed Manual Diagnostics Schema
Both **"Copy debug info"** and pre-filled **"Report on GitHub"** issue URLs emit a compact, human-readable Markdown key-value block built strictly from a **closed allowlist**:

```markdown
- toolsVersion: 1.0.0
- toolId: compress
- errorCode: WASM_LOAD_FAILED
- message: Could not load WebP encoder chunk while offline.
- browser: Safari 18.4
- os: iOS 18.4
- viewport: 390x844
- isOffline: true
- isPWA: false
- fileMime: image/jpeg
- fileSizeBucket: 10-25 MB
```

- **Closed static message catalogue**: `message` resolves strictly from a closed `errorCode → static message` catalogue in `@tools/core` ([ADR-0008](adr/0008-closed-catalogue-diagnostics.md)); free-form caller strings and runtime `Error.message` values are never accepted into exported diagnostics.
- **Strictly excluded by construction**: Raw `error.stack`, filenames, file contents, URL `#fragments`, EXIF metadata, passphrases, and arbitrary user strings.

### 4.5 Cloudflare Pages Hosting & Security Headers (`apps/web/public/_headers`)
```text
/*
  Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  Cross-Origin-Resource-Policy: same-origin
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()
  X-Content-Type-Options: nosniff
  Cache-Control: no-cache

/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
```
*(Enforced strictly with `style-src 'self'` — zero inline `style`/`:style`, `v-show`, or `v-html` — via `scripts/headers.mjs` and `scripts/check-vue-templates.mjs`. `COOP` + `COEP: require-corp` works cleanly on 100% self-hosted assets, acts as a browser tripwire against accidental external embeds, and future-proofs v2.)*

---

## 5. Runtime Risk Mitigations, Guardrails & Budgets

### 5.1 Memory, Canvas & File-Size Guardrails
iOS Safari enforces a hard `16,777,216 px` (`4096×4096`) single-canvas limit, an aggregate tab canvas cap (~224–384 MB), and silent Jetsam process kills (~150–300 MB RAM). WASM linear memory (`memory.grow()`) also never shrinks until the Worker terminates.

**Policy**: Show calm amber **soft warnings with an explicit *"Continue anyway"* override** for size/count ceilings, while strictly enforcing **browser-fatal technical guards** (`concurrency = 1`, `canvas.width = 0; height = 0` cleanup, immediate `worker.terminate()` after every job/cancel/navigation, and `<= 4096×4096` / `16 MP` canvas clamping on iOS Safari):

| Tool | Mobile Soft Warn | Desktop Soft Warn | Browser-Fatal Technical Guardrails |
| :--- | :--- | :--- | :--- |
| **PDF Organizer & Redactor** | `> 25 MB` or `> 40 pages` | `> 100 MB` or `> 150 pages` | Sequential thumbnails (`concurrency = 1`, `<= 0.5 MP`), release every canvas immediately, sequential rasterize-redact at 150–200 DPI (clamped `<= 16 MP` on mobile), terminate `pdfjs-dist` worker after export |
| **Image Compress & Convert** | `> 20 images` or `> 50 MB total` | `> 50 images` or `> 250 MB total` | Sequential `concurrency = 1`, terminate `@jsquash/*` Worker after batch, warn/block single images `> 16 MP` on iOS Canvas paths, route WebP via `@jsquash/webp` |
| **Image Editor & Redactor** | `> 12 MP` or `> 20 MB` | `> 40 MP` or `> 50 MB` | Auto-clamp working edit canvas to `4096 px` max edge on mobile (*"Scaled for mobile memory"* note); lossless binary EXIF-strip bypass handles unedited photos up to `50 MB` without touching Canvas |
| **Secret Locker** | `.enc > 50 MB` | `.enc > 200 MB` | Auto-switch text from `#fragment` link to copyable armored block above `4 KB`; terminate `hash-wasm` Worker immediately after key derivation |

### 5.2 Offline WASM/Chunk Fallback & Safari 7-Day ITP Note
- **Uncached Tool / WASM offline recovery**: Show a calm inline banner (*"This tool needs a one-time download while online, or use 'Download all tools for offline use' in About"*) with a **Retry** button.
  - **Secret Locker**: Never silently fall back from Argon2id to a weaker KDF (keeps format security and cross-device decryption deterministic).
  - **Image Compress & Convert**: If the **Tool** JS is cached but a `@jsquash/*` codec is uncached offline, allow native Canvas JPEG/PNG export while clearly marking uncached WASM codecs as unavailable offline.
- **Safari 7-day ITP cache eviction**: Because v1 writes zero `localStorage` or user datasets, eviction cannot cause data loss—it only clears cached Service Worker assets in regular Safari tabs after 7 inactive days. Do **not** call `navigator.storage.persist()` or show eviction warnings; place one quiet tip beneath `/about`'s offline warm-up button: *"On Safari, add to Home Screen so cached tools stay available offline beyond 7 days."*

### 5.3 CI-Enforced Bundle Budgets (Gzipped)
- **Initial Shell payload** (`/`, `/about`, or empty **Tool** route before heavy libs load): **`<= 85 KB gz`** total (`<= 35 KB` self-hosted variable font + `<= 50 KB` JS/CSS; see [ADR-0009](adr/0009-shell-budget-and-vue-ergonomics.md)).
- **Per-Tool lazy JS chunk** (excluding on-demand `pdfjs-dist` worker, lazy **Engines**, and lazy `.wasm`/model binaries): **`<= 200 KB gz`**.
- **Heavy Assets & Runtime Ledger** (post-v1, [ADR-0004](adr/0004-heavy-assets-warmup-and-sourcing.md)): Single on-demand asset hard cap **`<= 15 MB` raw**; any **Tool** whose on-demand binary/model set exceeds **`2 MB` raw** must be classified in the Heavy tier of `offline-assets.json`; every lazy chunk, WASM binary, or model `> 200 KB` raw is printed in the automated Heavy Runtime Ledger and tracked in [docs/HEAVY_RUNTIMES.md](HEAVY_RUNTIMES.md).

---

## 6. Verification Strategy & CI Quality Gates

1. **Unit Tests (`Vitest`)** — focused on pure, high-risk logic in `packages/core` and tool engines:
   - **Secret Locker**: `version = 1` binary envelope round-trip (text `#fragment` + `.enc` filename preservation), wrong passphrase rejection, tampered ciphertext/header rejection, `> 4 KB` armored fallback.
   - **Image Editor & Redactor**: Lossless binary EXIF/XMP/PNG chunk stripper verified to remove 100% of GPS/EXIF/XMP/tEXt/iTXt bytes without re-encoding pixels.
   - **PDF Organizer & Redactor**: Redact-and-flatten output verified via `pdfjs-dist` text extraction to confirm zero leaked text under redacted regions + Info/XMP metadata cleared.
   - **Diagnostics Scrubber**: Closed-allowlist serializer verified to drop stacks, filenames, `#fragments`, and arbitrary strings.
2. **Playwright E2E + Automated Privacy Gate** (runs on every PR against built `vite-ssg` output served with real `public/_headers`):
   - **Zero external network requests** (fails on any request outside `'self'`).
   - **Zero browser storage writes** (`localStorage`, `sessionStorage`, and `IndexedDB` remain empty across all routes).
   - **Zero CSP console violations** and verified `COOP`/`COEP`/`CORP` response headers.
   - **Dependency license allowlist check** (fails CI on any GPL, LGPL, or AGPL package).
   - **Bundle-size budget check** (`<= 85 KB gz` **Shell**; `<= 200 KB gz` per-**Tool** lazy JS).
   - **1 happy-path + offline Airplane Mode smoke test** per **Tool**.
3. **Manual Real-Device QA Checklist (Milestone 3 Gate)**:
   - Real iOS Safari (regular tab + installed Home Screen PWA), Android Chrome, and Desktop Safari/Firefox/Chrome.
   - Verify large mobile files/batches, `navigator.share({ files })`, `100dvh` safe-area insets, swipe-dismissible bottom sheets, `Update available · Reload` pill, Airplane Mode offline use, and desktop `<kbd>` / `?` keyboard shortcuts.

---

## 7. Solo-Builder MVP Milestone Roadmap

All 18 **Tools** launch publicly together at `v1.0.0` (Cloudflare Pages preview deploys ran from Milestone 1, expanding from the initial 4 core **Tools** to the full 18-**Tool** lineup prior to `v1.0.0`).

### Milestone 1 — Foundation + Secret Locker (`/`, `/about`, `/lock`)
- **Build**: 4-tier `pnpm` monorepo, `vite-ssg` (zero inline scripts), `vite-plugin-pwa` (`registerType: 'prompt'`), Tailwind CSS v4 monochrome light/dark tokens, self-hosted variable font, core **Shell** + scrubbed manual diagnostics, `public/_headers` (CSP/COOP/COEP), Cloudflare Pages preview deploy, CI privacy/CSP/license/bundle gates, and complete **Secret Locker** (`/lock`).
- **Exit criteria**: Preview URL serves `/`, `/about`, and `/lock` with zero external requests, zero CSP errors, `<= 80 KB gz` initial **Shell**, passing Secret Locker unit + Playwright tests, and verified `#fragment` + `.enc` round-trips in Airplane Mode.

### Milestone 2 — Image Tools (`/compress`, `/edit`)
- **Build**: Complete remaining **Shell** primitives (batch Dropzone, Stage & Preview Frame, Inspector/Bottom Sheet, `?` Shortcuts popover); ship **Image Compress & Convert** (`/compress`) with lazy `@jsquash/*` ephemeral Workers + `client-zip`, and **Image Editor & Redactor** (`/edit`) with Paint-style crop/redact/markup + `exifr` + lossless binary EXIF stripper.
- **Exit criteria**: Both **Tools** pass unit (lossless EXIF strip), Playwright privacy/happy-path/offline tests, Safari WebP encoding check, and `<= 200 KB gz` lazy JS budgets.

### Milestone 3 — PDF Organizer & Redactor + Cross-Device Hardening (`/pdf` + QA)
- **Build**: Ship **PDF Organizer & Redactor** (`/pdf`) with `@cantoo/pdf-lib` + lazy `pdfjs-dist` sequential thumbnail/rasterize-flatten pipeline + Info/XMP strip + `client-zip` split export; wire `/about`'s 1-click *"Download all tools for offline use"* cache warm-up.
- **Exit criteria**: PDF redact-and-flatten unit tests confirm zero hidden text leaks; all shipped **Tools** pass automated Playwright + privacy gates; prioritized real-device iOS Safari / Android Chrome / Firefox QA checklist passes cleanly.

### Milestone 4 — OSS Launch Readiness (`v1.0.0`)
- **Pre-launch gate**: Finalize PWA icon/wordmark, 404/SEO/Open Graph metadata, `/lock` v1 freeze ([ADR-0005](adr/0005-secret-locker-v1-envelope.md)), OSS launch copy, and `v1.0.0` release readiness across all 18 shipped **Tools** (brand **amrf/Tools**, domain `tools.amrf.dev`, repo `https://github.com/amurf/tools`).
- **Build**: Ship `LICENSE` (**MIT**), `THIRD_PARTY_NOTICES.md`, `README.md` with *"How to verify zero-cloud"* guide, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, GitHub issue templates matching the scrubbed diagnostics Markdown block, static `404.html` / `robots.txt` / `sitemap.xml`, and live GitHub Sponsors link.
- **Exit criteria**: Production Cloudflare Pages deploy on `tools.amrf.dev` passes the live smoke suite + prioritized real-device QA gate (`#14`), `v1.0.0` tagged, and all 18 **Tools** launch publicly together.

---

## 8. Explicit Out-of-Scope Boundaries (v1)

- **Stateful Tools & workspace save/restore contracts**: Excluded under v1's 100% **Stateless Tool** + zero-`localStorage` decision.
- **Multi-threaded (`SharedArrayBuffer`) WASM, heavy runtimes & copyleft engines**: Excluded (`ffmpeg.wasm`, `exiftool-wasm`, `mupdf`, `ghostscript-wasm`, `libheif-js`/`heic2any`).
- **Enterprise Shell chrome**: No tool-switcher menus, sidebars, cross-**Tool** command palettes, manual theme toggles, or global settings pages.
- **Accounts, cloud sync, paywalls, or telemetry**: Excluded by design; free & open-source with transparent GitHub Sponsors link only.
- **Legacy browser support**: Evergreen Chrome, Firefox, and Safari (last 2 versions) only.
