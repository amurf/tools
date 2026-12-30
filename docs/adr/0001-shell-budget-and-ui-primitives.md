---
status: accepted
---

# Native `<dialog>` and pure-CSS positioning instead of `reka-ui` in `@tools/ui`

`docs/SPEC.md` §3.4 and §4.2 call for `reka-ui` headless primitives while §5.3 enforces a `<= 45 KB gz` initial **Shell** JS+CSS budget across all routes. Adding `reka-ui` to lazy **Tools** transitively imports Vue's `reactive` (full collection proxy handlers), `defineAsyncComponent`, and `Teleport`, which Rolldown cannot split out of the root `app.js` Vue runtime chunk (`+2.0–3.0 KB gz`), pushing `index.html` and `about.html` over `45.00 KB gz`. We use native modal `<dialog>` (`showModal()` focus trapping, inert backdrop, `Esc` dismissal) for `InspectorPanel`, pure CSS positioning (`right-0 top-full mt-2` inside the header trigger wrapper, replacing `@floating-ui/dom` to remove `~8.5 KB gz` from every Tool's first-click path) for `ShortcutsPopover`, and accessible `role="switch"` / roving-`tabindex` `role="radiogroup"` controls so every **Shell** route stays under `45 KB gz` with full keyboard and CSP (`style-src 'self'`) compliance.

## Consequences

- Do not install `reka-ui` (or any Vue component library importing `Teleport`, `TransitionGroup`, or `defineAsyncComponent` in lazy chunks) without verifying `pnpm check:bundle` keeps every route within the **Shell** JS+CSS budget (`<= 50.00 KB gz` per [ADR-0009](0009-shell-budget-and-vue-ergonomics.md)).
- `InspectorPanel` mobile bottom sheet relies on evergreen `<dialog>.showModal()` (supported across all target Chrome, Firefox, and Safari versions in `SPEC.md` §1.4).
- Avoid adding floating positioning libraries (`@floating-ui/dom`, Popper) for simple header dropdowns; prefer static CSS positioning relative to the trigger container.
- Keep `ToolLazyLoader` and `TOOL_LOADERS` split behind the lazy `apps/web/src/toolRoute.ts` / `toolLoaders.ts` chunk (outside `app.js`) so `/` and `/about` never pay per-**Tool** loader or `__vite__mapDeps` overhead as **amrf/Tools** scales toward 100 **Tools**.
