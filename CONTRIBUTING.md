# Contributing to amrf/Tools

Thank you for your interest in **amrf/Tools**! This is a solo-maintained, zero-cloud open-source project with strict privacy, performance, and craft guardrails. Reading the short rules below before opening a PR saves everyone time.

## Tool Inclusion Bar

Before proposing or building a new **Tool**, check that it passes all four criteria from [docs/SPEC.md](docs/SPEC.md):

1. **One clear job**: Usable in seconds with zero onboarding or cluttered settings.
2. **Noticeable craft upgrade**: Faster, calmer, ad-free, and genuinely ergonomic on mobile compared to typical web search results.
3. **100% local & zero-account**: Runs entirely client-side with a silent DevTools Network tab during normal use and zero `localStorage` / `sessionStorage` / `IndexedDB` writes.
4. **Lightweight & solo-maintainable**: Reuses `@tools/ui` / `@tools/core` primitives without bloating the Shell or pulling in heavy/copyleft runtimes.

Please open a **Tool Proposal** issue first before writing a large PR so we can align on scope, route name, and runtime budgets.

## Hard Architectural Guardrails (CI-Enforced)

Every pull request must pass `pnpm verify`, which enforces:

- **Zero external network calls** and **zero storage writes** across all routes (Playwright privacy gate).
- **Zero inline `<script>` / `<style>`**, zero `:style` / `v-show` / `v-html` (`pnpm check:templates`, strict `style-src 'self'` CSP).
- **Bundle budgets** (`pnpm check:bundle`):
  - Initial **Shell**: `<= 85 KB gz` total (`<= 50 KB gz` JS+CSS + `<= 35 KB` variable font).
  - Per-**Tool** lazy JS graph: `<= 200 KB gz`.
  - Single on-demand asset ceiling: `<= 15 MB` raw (any Tool with `> 2 MB` raw binaries/models belongs in the opt-in **Heavy Asset** tier).
- **Permissive-only dependencies** (`pnpm check:licenses`): MIT, Apache-2.0, BSD, ISC, and MPL-2.0 for runtime code (SIL OFL-1.1 for self-hosted fonts only). Zero GPL, LGPL, or AGPL dependencies anywhere.
- **Unidirectional monorepo boundaries** (`pnpm check:boundaries`): Tools depend only on `@tools/ui`, `@tools/core`, and lazy `@tools/engine-*` — never on sibling Tools.

## Local Development

Requirements: **Node >= 22** and **pnpm 10**.

```bash
pnpm install
pnpm dev              # Start local Vite dev server
pnpm verify:fast      # Format, lint, typecheck, unit tests, boundaries, comments, templates, licenses
pnpm verify           # Full gate including vite-ssg build, bundle budgets, and Playwright E2E
```

## Documentation & Standards

- [docs/SPEC.md](docs/SPEC.md) — Product & architecture specification
- [docs/DESIGN.md](docs/DESIGN.md) — Visual language, monochrome tokens, and workbench ergonomics
- [CODING_STANDARDS.md](CODING_STANDARDS.md) — Vue 3.5+ / `vite-ssg` / dependency-pin invariants
- [GLOSSARY.md](GLOSSARY.md) — Canonical domain vocabulary
- [docs/adr/](docs/adr/) — Architectural Decision Records
- [docs/agents/new-tool-checklist.md](docs/agents/new-tool-checklist.md) — Checklist for adding a Tool
