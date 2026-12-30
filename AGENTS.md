## Agent skills

### Product & architecture spec

Scope, Shell boundaries, budgets, and Tool requirements live in `docs/SPEC.md` (read when proposing, implementing, or reviewing Tools). For new Tool proposals or scaffolding, see `docs/agents/new-tool-checklist.md`.

### Design system & UI craft

Linear Focus visual language, unified Tool workbench anatomy, progressive disclosure, and 1-click export UX live in `docs/DESIGN.md` (read when designing, building, or reviewing UI, Tool workbenches, or Shell pages).

### Coding standards & verification

Vue 3.5+ conventions, judgement-call standards, runtime invariants, and dependency-pin invariants live in `CODING_STANDARDS.md` (read when writing or reviewing code, adding tests, or upgrading dependencies). Run `pnpm verify:fast` while iterating; run `pnpm verify` (or `pnpm build` plus targeted Playwright specs when modifying `e2e/` or UI copy) before pushing to `main`.

### Issue tracker

Issues and specs are tracked in GitHub Issues (`amurf/tools`) via `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
