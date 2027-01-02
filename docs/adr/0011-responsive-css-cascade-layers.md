---
status: accepted
---

# Lift responsive Tailwind `@media` utilities into ordered `bp-*` cascade layers

**amrf/Tools** splits CSS into an eager **Shell** stylesheet (`apps/web/src/styles/app.css`, subject to [ADR-0009](0009-shell-budget-and-vue-ergonomics.md)'s `<= 50 KB gz` budget) and a lazy **Workbench** stylesheet (`packages/ui/src/styles/workbench.css`) loaded only when a **Tool** or secondary panel mounts. Because Tailwind v4 emits both base utilities (`.py-6`, `.hidden`, `.min-h-11`) and responsive variants (`.sm:py-12`, `.sm:inline`, `.md:py-0`) inside the same `@layer utilities`, loading `workbench.css` after `app.css` lets later base utilities in `workbench.css` override earlier responsive variants in `app.css` with equal specificity. `scripts/css-cascade-layers.mjs` lifts responsive breakpoint `@media` blocks out of `@layer utilities` into explicit ordered cascade layers (`bp-sm`, `bp-md`, `bp-lg`, `bp-xl`, `bp-2xl`) declared at the top of both stylesheets so responsive utilities always win over unprefixed utilities regardless of stylesheet load order.

## Considered Options

- **Bundle all Tool and Shell utilities into one `app.css` stylesheet:** Avoids cross-stylesheet cascade collisions, but violates [ADR-0009](0009-shell-budget-and-vue-ergonomics.md)'s `<= 50 KB gz` initial **Shell** budget by shipping lazy **Workbench** CSS on `/` and `/about`.
- **Rely on manual `!important` overrides or avoid responsive classes in Shell components:** Fragile against future Tailwind edits and leaks cascade workarounds into component templates.

## Consequences

- Both `app.css` and `workbench.css` must keep the shared `@layer properties, base, components, utilities, bp-sm, bp-md, bp-lg, bp-xl, bp-2xl;` declaration, and `workbench.css` must keep `@import 'tailwindcss/theme' reference;` so responsive breakpoint rules emit without duplicating root theme variables.
- Vite applies `liftResponsiveUtilityLayers()` across both dev HMR and production builds (enforced by `scripts/css-cascade-layers.test.ts`).
