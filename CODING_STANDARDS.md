# Coding Standards

Judgement-call conventions and non-obvious invariants not already enforced by Oxfmt, Oxlint, `vue-tsc`, or `scripts/check-*.mjs`. Mechanical rules live in [vite.config.ts](vite.config.ts), [tsconfig.base.json](tsconfig.base.json), and `scripts/check-*.mjs`.

## Vue 3.5+ & `vite-ssg`

- Prefer idiomatic Vue 3.5+ `<script setup lang="ts">` syntax everywhere: `defineModel()` for two-way component bindings, reactive props destructuring, same-name `:prop` shorthand, native `v-model` on form elements, conditional named slots (`<template v-if #...>`), `reactive`/`readonly` where grouped state is clearer, and `useId()` for SSR-safe unique DOM IDs (`aria-labelledby`, form labels). Never hand-roll prop/emit or `:value`/`@input` workarounds just to micro-optimize Shell bytes ([ADR-0009](docs/adr/0009-shell-budget-and-vue-ergonomics.md)).
- Keep runtime state SSR-safe: create reactive singletons inside app-scoped factories (`create*State()`) and share them via typed `InjectionKey` + `provide`/`inject` in `apps/web/src/main.ts` rather than module-level mutable refs.
- For SSR-to-client hydration hand-off (e.g. pre-rendered Tool summaries), capture SSR DOM text once during initial `setup()` via an explicit element ID/contract rather than querying live DOM inside a reactive `computed()`, and keep SSR-only lookup tables (`apps/web/src/index-copy.ts`) as pure object literals so Rolldown tree-shakes them out of client bundles.
- Split Tool workbenches into focused child components or a `use<Tool>Workbench.ts` composable (`scripts/check-vue-templates.mjs` enforces the SFC line ceiling).

## Runtime & Browser Invariants

- Scope global `window` `paste` and `keydown` listeners using `isEditableTarget` and `isComposingEvent` from `@tools/core` (or `useKeyboardShortcuts` from `@tools/ui`). When arrow-navigating a list outside an input, keep DOM focus synced with the active highlight so `Enter` always activates the highlighted item, and restore focus to a sensible anchor whenever a triggered button unmounts via `v-if`.
- Register ephemeral Web Workers with `session.manageWorker(runner)` and call `session.reset()` on Wipe/Reset (canceling without disposing) while reserving `session.dispose()` / `session.onDispose()` for terminal unmount/route-leave.
- Guard multi-step async workflows with a monotonic sequence token or `AbortSignal` (`isCurrentOp(signal)`): check after every `await` (before spawning a worker or committing state) AND inside `catch`/`finally` so an aborted op never clobbers a newer op's `processing` flag or resources; give background previews their own abort slot separate from load/export.
- Map caught errors to fixed, actionable user-facing messages before passing them to `DiagnosticsBanner` (keep raw `err.message`, filenames, and user content out of diagnostics).
- Keep media, bfcache, and Cache Storage lifecycles cross-browser safe: resolve `<video>` metadata on `loadedmetadata` with a timeout, verify WebCodecs `canDecode()` before transcoding, restore any `pagehide`-disposed state on `pageshow`, and strip `Content-Encoding` + validate content-type/magic bytes before `cache.put()`.

## Single Source of Truth

- Define canonical **amrf/Tools** names, routes, and page titles once in `@tools/core` (`TOOLS_NAME`, `TOOLS_ROUTES`, `TOOLS`, `getRouteTitle`); import from `@tools/core` rather than duplicating route lists or reaching into internal package files.
- Co-locate each Tool's declarative `GuardrailPolicy` inside its own workbench composable and pass it to `@tools/core`'s `evaluateGuardrails(policy, input)` rather than maintaining a centralized per-Tool policy switch in `@tools/core`.
- Define expected CSP and HTTP security header assertions once in `scripts/headers.mjs` and reuse them across unit tests and Playwright E2E tests.
- Extract shared byte/media/geometry helpers (`canvasToBlob`, `useWorkbenchBase`, `SignaturePad`) into `@tools/core` / `@tools/ui` rather than duplicating helpers across Tools.

## Dependency-Pin & Architecture Invariants

Before upgrading, adding, or specifying packages, query exact npm metadata (`npm view <pkg> version license dependencies`), verify permissive SPDX licenses against `scripts/check-licenses.mjs` (`pnpm check:licenses`), and check [docs/adr/](docs/adr/). Preserve these standing constraints unless verified end-to-end against `pnpm verify`:

- **`vue-router@^4.6.5`**: Pinned to `4.x`. `vue-router@5.x` unconditionally writes `sessionStorage['vue-router:scroll']` on `push`/`replace` with no opt-out, violating v1's zero-storage guarantee.
- **`typescript@^6.0.3`**: Pinned to `<7` until `@volar/typescript` (`vue-tsc`) supports TypeScript 7.
- **Native Service Worker registration in `apps/web/src/pwa.ts`**: Register `/sw.js` directly with `navigator.serviceWorker.register` instead of `workbox-window` / `virtual:pwa-register` to eliminate 2 chained startup requests and keep initial Shell headroom comfortably under `<= 50 KB gz` ([ADR-0009](docs/adr/0009-shell-budget-and-vue-ergonomics.md)).
- **No `workbox-expiration`**: Never add `expiration` options to Workbox `runtimeCaching` rules—`workbox-expiration` creates an IndexedDB database, violating v1's zero-IndexedDB gate.
- **No `reka-ui` in `@tools/ui`** ([ADR-0001](docs/adr/0001-shell-budget-and-ui-primitives.md), [ADR-0009](docs/adr/0009-shell-budget-and-vue-ergonomics.md)): Avoid Vue component libraries that pull `Teleport`, `TransitionGroup`, or `defineAsyncComponent` into the root `app.js` Shell chunk.
- **On-demand PDF engines** ([ADR-0002](docs/adr/0002-pdf-on-demand-engine-chunking.md), [ADR-0003](docs/adr/0003-lazy-shared-engine-packages.md)): Keep `@cantoo/pdf-lib` and `pdfjs-dist/legacy/*` strictly behind dynamic `import()` inside `@tools/engine-pdf` and `@tools/pdf`.
