# New Tool Checklist & Issue Template

Reference for proposing, reviewing, or scaffolding a new **Tool** in **amrf/Tools**. Use canonical terms from [GLOSSARY.md](../../GLOSSARY.md) (**amrf/Tools**, **Shell**, **Tool**, **Stateless Tool**, **Tool Category**, **Engine**, **Heavy Asset**).

## Inclusion & Privacy Bar

Every new **Tool** must satisfy [docs/SPEC.md](../SPEC.md) §1.2 and these standing invariants:

- **Stateless & zero-egress**: Zero writes to `localStorage`, `sessionStorage`, or `IndexedDB`; zero external network requests (`connect-src 'self'`).
- **CSP & Vue template gate** ([scripts/headers.mjs](../../scripts/headers.mjs), [scripts/check-vue-templates.mjs](../../scripts/check-vue-templates.mjs)): Strict `style-src 'self'` and `script-src 'self' 'wasm-unsafe-eval'` (no `'unsafe-eval'`). Templates must omit `v-html`, `v-show`, `style`/`:style`, and `data-testid`; use Vue 3.5 same-name `:prop` shorthand.
- **Permissive runtime licenses** ([scripts/check-licenses.mjs](../../scripts/check-licenses.mjs)): Allowlist is `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `0BSD`, `ISC`, `MPL-2.0` (`OFL-1.1` only for `@fontsource*` packages). Before recommending or adding a dependency, verify exact SPDX metadata with `npm view <pkg> version license dependencies`.
- **Bundle, Engine & Heavy Asset budgets** ([ADR-0001](../adr/0001-shell-budget-and-ui-primitives.md), [ADR-0002](../adr/0002-pdf-on-demand-engine-chunking.md), [ADR-0003](../adr/0003-lazy-shared-engine-packages.md), [ADR-0004](../adr/0004-heavy-assets-warmup-and-sourcing.md), [ADR-0009](../adr/0009-shell-budget-and-vue-ergonomics.md)): Initial **Shell** `<= 85 KB gz` (`<= 50 KB gz` JS+CSS); per-**Tool** lazy JS chunk `<= 200 KB gz`; single on-demand asset hard cap `<= 15 MB` raw. Keep heavy engines/WASM behind dynamic `import()` on intake/export inside ephemeral single-threaded Web Workers (zero `SharedArrayBuffer`) terminated on finish, cancel, wipe, or unmount. Classify any **Tool** with `> 2 MB` raw combined on-demand binaries/models as carrying **Heavy Assets** (excluded from default `/about` warm-up; pinned-URL + SHA-256 build fetch; explicit MB readout). Record any new `> 200 KB` raw runtime dependency in [docs/HEAVY_RUNTIMES.md](../HEAVY_RUNTIMES.md).
- **Mobile, UX & diagnostics safety**: Follow [docs/DESIGN.md](../DESIGN.md) for Linear Focus anatomy, progressive disclosure, aligned inspector controls, and 1-click export. Enforce soft-warn size/count guardrails, `>= 44×44px` touch targets, `100dvh` safe-area layout, immediate `canvas.width = 0; height = 0` and `ObjectURL` cleanup, and zero user content/filenames/secrets in `DiagnosticsBanner`.
- **Count-free copy & assets**: Never hardcode **Tool** or **Tool Category** counts in docs, UI copy, or static assets (including `apps/web/public/og-image.png`). Keep code driven by `TOOLS`, `TOOL_CATEGORIES`, and `offline-assets.json`, and use count-free phrasing everywhere user-facing.

## Registration Touchpoints

When scaffolding a **Tool**, wire all of these without breaking unidirectional boundaries (`packages/tools/*` imports only `@tools/ui`, `@tools/core`, and dynamically imported `packages/engines/*` — never sibling tools):

1. `packages/tools/<pkg>` (`@tools/<pkg>`, `index.ts` exporting `<Tool>Workbench.vue` directly — `apps/web/src/ToolRouteView.vue` and `apps/web/src/toolLoaders.ts` handle lazy single-hop `ToolLazyLoader` wrapping while `apps/web/src/routes.ts` handles intent prefetching — `<Tool>Workbench.vue` `<= 520` lines, `use<Tool>Workbench.ts` composable with local `GuardrailPolicy` passed to `evaluateGuardrails(policy, input)`, `useToast()`, and unit tests) and, where shared across 2+ **Tools**, a lazy **Engine** in `packages/engines/*`.
2. `@tools/core` (`TOOLS_ROUTES`, `TOOLS` with **Tool Category** assignment — keeping index-only copy out of `app.js`).
3. `apps/web` (`TOOL_LOADERS` lazy entry in `apps/web/src/toolLoaders.ts`, `TOOL_PACKAGE_BY_ID` entry in `apps/web/src/tool-packages.ts`, 1-line `summary` + optional grouped `label` in `TOOL_COPY` inside `apps/web/src/index-copy.ts`, and `scripts/heavy-assets.manifest.json` if shipping external model weights).
4. `e2e/<tool>.spec.ts` (happy-path + Airplane Mode offline test; do not append new tools to `e2e/offline-warmup.spec.ts`, which tests warm-up mechanics across a representative subset).
5. [docs/HEAVY_RUNTIMES.md](../HEAVY_RUNTIMES.md) if introducing a `> 200 KB` raw lazy runtime (`scripts/check-bundle-budget.mjs` derives Tool chunk prefixes automatically from Rolldown's `dist-graph.json` and `TOOL_PACKAGE_BY_ID`, per [ADR-0007](../adr/0007-rolldown-dist-graph-seam.md)).
6. [README.md](../../README.md) (single human-facing **Tool** overview table; do not duplicate per-**Tool** rosters in `docs/SPEC.md` or hardcode **Tool** counts).

## GitHub Issue Template (Tool Proposals)

1. Deduplicate first via `gh issue list --state all --limit 200 --json number,title,state,labels`.
2. Label with `enhancement` and `needs-triage`.
3. Title format: `<Tool Name> (/<route>): <Concise Core Job & Hook>`
4. Include six sections:
   - `## Why this Tool` — concrete privacy/usability sting vs. existing web results.
   - `## What to build` — package path, reused `@tools/ui` / `@tools/core` primitives, Stage 1 intake, Stage 2 workbench, export & 1-click Wipe.
   - `## Technical & Privacy Architecture` — exact stack/licenses (`0 KB` or verified SPDX), Worker/WASM/CSP/memory handling, and **amrf/Tools** registration touchpoints.
   - `## Guardrails & Mobile Ergonomics` — mobile/desktop soft warnings, hard caps, touch layout, and desktop keyboard shortcuts (`?` popover).
   - `## Explicit Non-Goals` — crisp scope exclusions to keep the **Tool** single-purpose and solo-maintainable.
   - `## Acceptance criteria` — checkboxes covering registration/budgets, core behavior, unit test vectors, `pnpm check:templates`, and Playwright E2E (offline Airplane Mode, zero egress, zero storage, zero CSP errors, `pnpm verify`).
