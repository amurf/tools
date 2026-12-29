# Design System & UI Craft (Linear Focus)

Prescriptive UI and interaction reference for the **Suite** (see [GLOSSARY.md](../GLOSSARY.md) for canonical terms, [docs/SPEC.md](SPEC.md) for Shell boundaries/budgets, [tokens.css](../packages/ui/src/styles/tokens.css) for Shell tokens, and [workbench.css](../packages/ui/src/styles/workbench.css) for lazy workbench tokens).

Every **Tool** should feel like one calm, focused Linear-grade instrument: minimal surface chrome, predictable geometry across all routes, and secondary controls tucked away until needed.

## 1. Visual Language, Surfaces & Density

- **Three-tier monochrome hierarchy**: Primary ink (`text-ink`) for headings and active values, secondary ink (`text-ink-secondary`) for labels and descriptions, muted ink (`text-ink-muted`) for tertiary metadata and hints. Apply `tabular-nums` to all sizes, counts, percentages, DPI readouts, progress indicators, and byte deltas.
- **Hairline framing & surfaces**: Separate UI surfaces with `1px` translucent hairline borders (`border-border`, `hover:border-border-strong`) and subtle surface stepping (`bg-canvas` → `bg-surface` → `bg-surface-subtle`).
- **Semantic paper surface (`bg-paper`)**: Use the semantic `--suite-paper` / `bg-paper` token (defined in `workbench.css`, always crisp print-paper `#ffffff` in both light and dark modes) for WYSIWYG print previews (`/invoice`, `/resume`) and white document/signature canvases (`/pdf`, `/sign`, `/fill`, `/passport`) instead of raw white utility classes.
- **Adaptive ergonomics & mobile-safe inputs**: Crisp desktop controls (`md:min-h-8`, `md:min-h-7` compact) and `>= 44×44px` touch targets on mobile (`min-h-11` / `.suite-touch-target`) across all buttons, segmented controls, sliders, disclosure toggles, color swatches, and per-card actions. Use `SuiteInput` and `SuiteTextarea` (`bg-canvas`, `min-h-11`, `text-sm md:text-xs`, `useId()` label wiring) so mobile inputs avoid iOS Safari auto-zoom.
- **Actionable signals only**: Reserve inline pills/highlights for actionable warnings or counts (`GPS · N tags`, `N redacted`, byte savings). Omit decorative status tags (`#fragment ready`, `AES-256-GCM`, `Zero-Egress CSP`, etc.).
- **CSP-safe styling**: Express dynamic visual states (including color swatches) via static Tailwind classes rather than inline `style`/`:style` attributes.

## 2. Layout, Shell & Offline Experience

- **Container width**: `ShellLayout` spans `max-w-6xl` so active workbenches breathe; focused non-workbench pages self-constrain cleanly:
  - Home (`/`): `max-w-2xl` — **2-column calm hairline cards** (`grid gap-3 sm:grid-cols-2`), grouped under calm hairline-headed static **Tool Categories** (*PDF*, *Documents & Text*, *Images & Photos*, *Video*, *Privacy & Security*) with zero search bar, navigation chrome, or per-card offline download bars/byte counters (preventing post-hydration layout shift and keeping offline UI / workbench CSS out of `/`).
  - About (`/about`): `max-w-xl` — flat hairline cards without inner divider lines or triple-nested borders inside the offline warm-up panel, preserving all 3 semantic `<section :aria-labelledby>` regions (`How it's private`, `Open source`, `Support`).
  - Stage 1 Idle / Secret Locker (`/lock`): `max-w-md` (`py-8`) for file-based Stage 1 screens and `max-w-lg` for Secret Locker.
- **Unified offline copy & placement**: Standardize offline labels to **`Save offline`** (action) and **`Offline ready`** (cached state) across each **Tool**'s quiet footer cue, `/about`'s warm-up panel, and the offline status pill. Keep per-**Tool** saving in each **Tool**'s footer and bulk/individual management on `/about`.
- **Lazy-loading continuity**: Render the route heading (`<h1>`) on the canvas above the loading card (keeping per-Tool summary copy out of `app.js` per `SPEC.md` §3.1 so Shell headroom stays lean, while intent prefetching mounts cached Tools synchronously with zero loading flash) and link directly to `/about` when offline.
- **Shell CSS budget discipline**: `apps/web/src/styles/app.css` contributes directly to the `<= 45 KB gz` Shell cap. Reuse existing Shell Tailwind utility classes on `/`, `/about`, and `ShellLayout`; place workbench-only primitives and styles in `@suite/ui` and `packages/ui/src/styles/workbench.css`.

## 3. Unified Tool Workbench Anatomy

Every file-based **Tool** follows the same two-stage skeleton:

1. **Stage 1 (Idle)**: Centered `max-w-md py-8` stack with a `text-xl` heading, `mt-1.5 text-sm leading-relaxed` 1-line summary, `FileDropzone` (clean hairline card, upload icon box, uppercase `·`-separated mono format list, primary CTA), and *"Stays on your device · Zero uploads"* quietly beneath.
   - **Heavy Assets on Stage 1 (`/ocr`, `/bg`)**: Place `HeavyAssetCue` **below** `FileDropzone` with `variant="outline"` so picking a file remains the sole primary focal CTA on entry while one-time download size stays transparent upfront. Promote `HeavyAssetCue` to `variant="primary"` in Stage 2 once a file is loaded.
2. **Stage 2 (Active)**:
   - **Canonical `WorkbenchHeader`**: Single-row header with bottom hairline (`border-b border-border pb-2.5`), `<h1>` (`text-sm font-medium`), `w-px` vertical hairline divider, single responsive truncated `<p>` (`font-mono text-xs text-ink-secondary tabular-nums`), right-aligned `#actions` slot (at most one contextual control such as `Undo`/`Redo`, `Import`, or a compact `SegmentedControl` mode switch — with dual-pane document builders `/invoice` and `/resume` pairing `Import` with the `lg:hidden` `Edit | Preview` switch on smaller screens), the mobile **`Settings`** trigger (`md:hidden`, identical label across all Tools), and the `?` `ShortcutsPopover`. Pull **Tool** titles from `@suite/core` (`getToolById`) and format every shortcut using uniform `⌘/Ctrl + ...` notation. Buttons that already render an inline `<kbd>` badge omit redundant `"Shortcut ..."` hover tooltips.
   - **Main stage + nested `ActionExportBar`**: Flex-1 preview canvas, editor, or 4-column desktop grid (`grid-cols-2 sm:grid-cols-3 lg:grid-cols-4`), with **`ActionExportBar` nested directly inside the main stage column on desktop** beneath the preview/grid so the primary export control stays aligned with the stage while the inspector scrolls independently.
   - **Self-framed `ActionExportBar`**: `framed` defaults to `true`, owning the edge-to-edge mobile sticky bar (`sticky bottom-0 z-20 -mx-5 border-t border-border-strong bg-surface px-5 py-3`) and desktop hairline card (`md:static md:mx-0 md:rounded-lg md:border md:border-border md:p-2.5`). Never wrap `ActionExportBar` in manual `-mx-4` / `sticky bottom-0` containers. Use `:framed="false"` only in inline card contexts like Secret Locker (`/lock`).
   - **Collapsible desktop `InspectorPanel`**: Always pass `collapsible` so desktop users can collapse the `268px` right-hand inspector to a narrow strip on `md:+` while mobile renders a swipe-dismissible `<dialog>` bottom sheet. `InspectorPanel` uses clean `space-y-4` vertical spacing (no implicit `divide-y` double borders) with sentence-case titles and `text-[11px] font-medium text-ink-secondary` section labels.

**Direct-input Tools (`/lock`)**: Single focal card (`max-w-lg`) with a quiet header action (`Unlock` / `Lock new`) + `?` shortcuts. Place compact format switches (`Text | File (.enc)`) inside the card header, hide them when auto-opening a `#fragment` link or `.enc` file, and pass `:framed="false"` on inline `ActionExportBar` instances.

## 4. Progressive Disclosure & Control Alignment

- **Default to essential controls (`InspectorDisclosure`)**: Surface only the primary choice(s) needed for 80% of tasks. Tuck secondary settings behind the shared `InspectorDisclosure` primitive (`Advanced` or a summary row such as `EXIF & GPS` → `GPS · N tags ▸`), collapsed by default with its own top hairline divider, `min-h-11 md:min-h-7` touch target, `aria-expanded`, and `aria-controls`.
- **Uniform inspector geometry**:
  - Multi-choice options (2–4 choices): quiet `text-[11px] font-medium text-ink-secondary` label above a **100%-width equal-column `SegmentedControl`** (`grid-flow-col auto-cols-fr`, **never `compact`** inside inspectors) so stacked bars align edge-to-edge. Reserve `compact` strictly for header, stage-toolbar, or card-header mode switches.
  - Boolean options: inline `SuiteSwitch` (`Label → On/Off` pill row).
  - Multi-line text inputs: `SuiteTextarea` (matching `SuiteInput` tokens and mobile-safe typography).
- **Grouped toolbars**: When a Tool exposes more than 4 canvas actions (e.g. `/edit`, `/fill`), group them into a compact top-level mode switch (e.g. `Redact | Markup | Trim`, `Select | Text | Mark | Sign`) that reveals only the active mode's sub-tools and updates the inspector contextually.
- **Quiet card grids**: On multi-item grids (e.g. `/pdf`, `/stitch`, `/gif`), keep per-card action buttons hidden at rest on desktop (`md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100`) while remaining visible on the active item and on mobile touch viewports.

## 5. Export, Reset & Feedback Contract

- **1-click export & action ordering**: Every export/strip/encrypt-file action uses a **single primary button** that builds the artifact and immediately triggers the browser download (or direct `<a download>` when pre-computed as in `/compress`). `ActionExportBar` renders primary actions **before** secondary outline `downloadUrl` (e.g. `Download .md`, `Export .*.json`) and `Share` actions. Never render a redundant `Download last export` button beside a 1-click export button, and demote form submit buttons to `outline` once a primary copy/output CTA is visible (as in `/lock`).
- **Single `Reset` action**: All file- and document-based **Tools** use one ghost `clear-label="Reset"` action per active view. Reserve `Clear / Wipe` exclusively for Secret Locker (`/lock`).
- **Calm, severity-accurate feedback**: Use `ProcessingGuardrailStrip` for active Worker progress + immediate **Cancel** and amber soft-warning overrides (*"Continue anyway"*), `DiagnosticsBanner` for persistent errors (never duplicated by standalone red alert boxes), and `SuiteToast` with explicit `:tone` (`default`, `success`, `warning`, `danger`) so errors, clipboard failures, and cancellations never display a green success dot. For **Tools** carrying **Heavy Assets** (`> 2 MB` raw models/WASM per [ADR-0004](adr/0004-heavy-assets-warmup-and-sourcing.md)), display the one-time download size transparently before fetching and keep `/about` opt-in warm-up separate from Standard **Tools**.
- **Mechanical enforcement**: `scripts/check-vue-templates.mjs` (`pnpm check:templates`) statically rejects manual `-mx-4` / `sticky bottom-0` action wrappers in Tool templates, `clear-label="Wipe"` outside `/lock`, `<InspectorPanel>` usages missing `collapsible`, and `compact` on `<SegmentedControl>` inside inspectors.
