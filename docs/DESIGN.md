# Design System & UI Craft (Linear Focus)

Prescriptive UI and interaction reference for the **Suite** (see [GLOSSARY.md](../GLOSSARY.md) for canonical terms, [docs/SPEC.md](SPEC.md) for Shell boundaries/budgets, and [tokens.css](../packages/ui/src/styles/tokens.css) for live color tokens).

Every **Tool** should feel like one calm, focused Linear-grade instrument: minimal surface chrome, predictable geometry across all routes, and secondary controls tucked away until needed.

## 1. Visual Language & Density

- **Three-tier monochrome hierarchy**: Primary ink (`text-ink`) for headings and active values, secondary ink (`text-ink-secondary`) for labels and descriptions, muted ink (`text-ink-muted`) for tertiary metadata and hints. Apply `tabular-nums` to all sizes, counts, percentages, and byte deltas.
- **Hairline framing**: Separate surfaces with `1px` translucent hairline borders (`border-border`, `hover:border-border-strong`) and subtle surface stepping (`bg-canvas` → `bg-surface` → `bg-surface-subtle`).
- **Adaptive ergonomics**: Crisp `32px` controls on desktop (`md:min-h-8`, `md:min-h-7` compact) and `>= 44×44px` touch targets on mobile (`min-h-11` / `.suite-touch-target`).
- **Actionable signals only**: Reserve inline pills/highlights for actionable warnings or counts (`GPS · N tags`, `N redacted`, byte savings). Omit decorative status tags (`#fragment ready`, `Zero-Egress CSP`, etc.).
- **CSP-safe styling**: Express dynamic visual states (including color swatches) via static Tailwind classes rather than inline `style`/`:style` attributes.

## 2. Layout & Width Rhythm

- **Container width**: `ShellLayout` spans `max-w-6xl` so active workbenches breathe; focused non-workbench pages self-constrain cleanly:
  - Home (`/`): `max-w-2xl` — **2-column calm hairline cards** (`grid gap-3 sm:grid-cols-2`), each with a minimal icon box, right-aligned route slug, title, and 1-line summary (no divider-list rows). At v1 (4 **Tools**) these sit in one 2×2 grid; post-v1 they group under calm hairline-headed static **Tool Categories** (*PDF*, *Documents & Text*, *Images & Photos*, *Video*, *Privacy & Security*) with zero search bar or navigation chrome, keeping index-only descriptions and SVG icon paths scoped to `IndexPage` rather than `app.js`.
  - About (`/about`): `max-w-xl` — **hairline cards without inner divider lines**, preserving all 3 semantic `<section :aria-labelledby>` regions (`How it's private`, `Open source`, `Support`).
  - Stage 1 Idle / Secret Locker (`/lock`): `max-w-md`–`max-w-lg` centered vertically.
- **Shell CSS budget discipline**: `apps/web/src/styles/app.css` contributes directly to the `<= 45 KB gz` Shell cap. Reuse existing Shell Tailwind utility classes on `/`, `/about`, and `ShellLayout`; place workbench-only styling in `packages/ui/src/styles/workbench.css`.

## 3. Unified Tool Workbench Anatomy

Every file-based **Tool** (`/compress`, `/edit`, `/pdf`) follows the same two-stage skeleton:

1. **Stage 1 (Idle)**: Centered title + 1-line summary above `FileDropzone` (clean hairline card, upload icon box, mono formats, primary CTA) with *"Stays on your device · Zero uploads"* tucked quietly beneath the card.
2. **Stage 2 (Active)**:
   - **Slim single-row header**: One `<h1>` (`text-sm font-medium`) + hairline divider + single responsive `<p>` (`font-mono text-xs tabular-nums`) that wraps cleanly on `< sm:` without duplicating DOM nodes. Right side holds at most one contextual control (`Undo`/`Redo`, or `Organize | Redact` compact `SegmentedControl`), the mobile **`Settings`** button (`md:hidden`, identical label across all Tools), and the `?` `ShortcutsPopover`.
   - **Main stage**: Flex-1 preview canvas or 4-column desktop grid (`grid-cols-2 sm:grid-cols-3 lg:grid-cols-4`).
   - **Collapsible desktop inspector**: `InspectorPanel` at **`268px` open by default** on `md:+`, collapsing to a narrow strip on click and rendering as a swipe-dismissible `<dialog>` bottom sheet on mobile.
   - **Pinned action bar**: Edge-to-edge sticky bottom bar on mobile (`sticky bottom-0 -mx-4 border-t ...`) settling into a crisp hairline card bar on desktop (`md:static md:mx-0 md:rounded-lg md:border`).

**Direct-input Tools (`/lock`)**: Single focal card (`max-w-lg`) with a quiet header action (`Unlock` / `Lock new`) + `?` shortcuts. Place compact format switches (`Text | File (.enc)`) inside the card header, and hide lock chrome completely when auto-opening a `#fragment` link or `.enc` file.

## 4. Progressive Disclosure & Control Alignment

- **Default to essential controls**: Surface only the primary choice(s) needed for 80% of tasks. Tuck secondary settings behind a clean inline disclosure button (`Advanced (…)` with `aria-expanded`, or a summary row such as `EXIF & GPS` → `GPS · N tags ▸`) collapsed by default.
- **Uniform inspector geometry**:
  - Multi-choice options (2–4 choices): quiet `text-[11px]` label above a **100%-width equal-column `SegmentedControl`** (`grid-flow-col auto-cols-fr`) so every segmented bar aligns edge-to-edge.
  - Boolean options: inline `SuiteSwitch` (`Label → On/Off` pill row).
- **Grouped toolbars**: When a Tool exposes more than 4 canvas actions (e.g. `/edit`), group them into a compact top-level mode switch (`Redact | Markup | Trim`) that reveals only the active mode's sub-tools and updates the inspector contextually.
- **Quiet card grids**: On multi-item grids (e.g. `/pdf`), keep per-card action buttons hidden at rest on desktop (`md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100`) while remaining visible on the active item and on mobile touch viewports.

## 5. Export, Reset & Feedback Contract

- **1-click export**: Every export/strip/encrypt-file action uses a **single primary button** that builds the artifact and immediately triggers the browser download (or direct `<a download>` when pre-computed as in `/compress`), paired with a quiet `SuiteToast` confirmation (bottom-right on desktop). Never display two primary export/download buttons side by side.
- **Single reset action**: Expose one ghost `Reset` (or `Clear / Wipe` in Secret Locker) action per active view, never duplicated between form and output panels.
- **Calm status feedback**: Use `ProcessingGuardrailStrip` for active Worker progress + immediate **Cancel** and amber soft-warning overrides (*"Continue anyway"*), and reserve `SuiteToast` for crisp post-action confirmations. For **Tools** carrying **Heavy Assets** (`> 2 MB` raw models/WASM per [ADR-0004](adr/0004-heavy-assets-warmup-and-sourcing.md)), display the one-time download size transparently before fetching and keep `/about` opt-in warm-up separate from Standard **Tools**.
