---
status: accepted
---

# Non-deployed Rolldown `dist-graph.json` seam instead of `build.manifest` or `dist/` scraping

Both `scripts/offline-manifest.mjs` and `scripts/check-bundle-budget.mjs` need exact per-route **Shell** chunks, per-**Tool** lazy JS/CSS graphs, and referenced binary **Heavy Assets**. Previously they reverse-engineered Vite's private minified `__vite__mapDeps` table with regexes, scraped `apps/web/src/toolLoaders.ts` as raw source text, and duplicated HTML/JS graph crawlers. We capture Rolldown's structured `OutputBundle` (`facadeModuleId`, `imports`, `dynamicImports`, `importedCss`, asset references) once during `generateBundle` in `apps/web/vite.config.ts`, write it outside `dist/` to `apps/web/.cache/dist-graph.json`, and query it through one shared `scripts/dist-graph.mjs` module.

## Considered Options

- **Vite's built-in `build.manifest` inside `dist/.vite/manifest.json`**: Standard format, but lands inside `dist/` (requiring post-build cleanup so it never deploys to Cloudflare Pages) and lacks pre-mapped **Tool** facade metadata without still scraping `toolLoaders.ts`.
- **Continue regex-parsing minified `dist/assets/*.js`**: Zero build-hook code, but silently breaks whenever Vite/Rolldown changes `__vite__mapDeps` codegen and forces unit tests to stub minified internals.

## Consequences

- `apps/web/.cache/dist-graph.json` is gitignored and never deployed to Cloudflare Pages, keeping `dist/` strictly runtime-only.
- `scripts/offline-manifest.mjs` and `scripts/check-bundle-budget.mjs` require `distGraph` via `scripts/dist-graph.mjs` with zero legacy `__vite__mapDeps` or `routes.ts` regex fallbacks, so production builds and script unit tests cross the exact same seam.
