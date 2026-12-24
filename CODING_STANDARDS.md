# Coding Standards

Judgement-call conventions and non-obvious invariants not already enforced by Oxfmt, Oxlint, or `vue-tsc`. Mechanical rules live in [vite.config.ts](vite.config.ts), [tsconfig.base.json](tsconfig.base.json), and `scripts/check-*.mjs`.

## Testing

- Use `@testing-library/vue` and `@testing-library/user-event` for component tests; do not add `@vue/test-utils`.
- Query DOM elements by accessible role, label, or text (`getByRole`, `getByLabelText`, `getByText`) in both unit and Playwright tests. Avoid `data-testid` attributes.
- Import Vitest APIs (`describe`, `it`, `expect`, `vi`) from `vite-plus/test`, not `vitest`.

## Vue 3.5+ & `vite-ssg`

- Keep runtime state SSR-safe: create reactive singletons inside app-scoped factories (`create*State()`) and share them via typed `InjectionKey` + `provide`/`inject` in `apps/web/src/main.ts` rather than module-level mutable refs.
- Use `useId()` for SSR-safe unique DOM IDs (`aria-labelledby`, form label bindings).
- Use Vue 3.4+/3.5+ same-name `v-bind` shorthand (`:status`, `:tool`, `:is-about-page`) when prop and identifier names match.

## Single Source of Truth

- Define canonical Suite names, routes, and page titles once in `@suite/core` (`SUITE_NAME`, `SUITE_ROUTES`, `SUITE_TOOLS`, `getRouteTitle`); import from `@suite/core` rather than duplicating route lists or reaching into internal package files.
- Define expected CSP and HTTP security header assertions once in `scripts/headers.mjs` and reuse them across unit tests and Playwright E2E tests.

## Dependency-Pin Invariants

Before upgrading or adding packages, query current npm versions and verify permissive licenses (`pnpm check:licenses`). Preserve these standing constraints unless verified end-to-end against `pnpm verify`:

- **`vue-router@^4.6.5`**: Pinned to `4.x`. `vue-router@5.x` unconditionally writes `sessionStorage['vue-router:scroll']` on `push`/`replace` with no opt-out, violating v1's zero-storage guarantee.
- **`typescript@^6.0.3`**: Pinned to `<7` until `@volar/typescript` (`vue-tsc`) supports TypeScript 7.
- **`workbox-window` modern ES alias**: Aliased to `workbox-window/build/workbox-window.prod.mjs` in `apps/web/vite.config.ts` to keep initial Shell JS+CSS within `<= 45 KB gz`.
- **No `workbox-expiration`**: Never add `expiration` options to Workbox `runtimeCaching` rules—`workbox-expiration` creates an IndexedDB database, violating v1's zero-IndexedDB gate.
