---
status: accepted
---

# Raise Shell JS+CSS budget to 50 KB gz and allow idiomatic Vue 3.5 syntax

With 18 **Tools** and the root **Shell** sitting at `45.00 KB gz` (`+1 B` headroom), the original `<= 45 KB gz` cap ([ADR-0001](0001-shell-budget-and-ui-primitives.md)) forced bans on idiomatic Vue 3.5 syntax (`defineModel()`, native `<input/textarea/select v-model>`, conditional named slots `<template v-if #...>`, `reactive`, and `readonly`) whose combined Rollup/Rolldown runtime overhead in `app.js` is only `~1–2 KB gz` (`< 10 ms` first load, Service Worker–cached thereafter). We raise the initial **Shell** JS+CSS budget from `45 KB` to **`50 KB gz`** (`<= 85 KB gz` total including the `<= 35 KB` variable font) and remove lint/template bans on those Vue 3.5 idioms so **Tool** **Workbenches** stay concise and maintainable while keeping our structural performance gates intact.

## Consequences

- `scripts/check-bundle-budget.mjs` enforces `<= 50.00 KB gz` initial **Shell** JS+CSS (`<= 85.00 KB gz` total with font), still tight enough to catch accidental library or **Tool**/**Engine** leaks into `app.js`.
- `defineModel()`, native `v-model`, conditional named slots, and `reactive`/`readonly` are permitted across `@tools/ui` and **Tools**.
- Architectural bans from [ADR-0001](0001-shell-budget-and-ui-primitives.md) remain in force: no `reka-ui`, `@floating-ui/dom`, `workbox-window`, `Teleport` (prefer native `<dialog>`), `TransitionGroup`, or `defineAsyncComponent` (prefer route/dynamic `() => import()`).
