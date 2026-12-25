#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 || $# -gt 2 ]]; then
  echo "Usage: $0 <name> [base-ref]" >&2
  exit 1
fi

name="$1"
base_ref="${2:-HEAD}"
repo_root="$(git rev-parse --show-toplevel)"
worktree_dir="${repo_root}/.worktrees/${name}"
branch_name="feat/${name}"

mkdir -p "${repo_root}/.worktrees"
git worktree add -b "${branch_name}" "${worktree_dir}" "${base_ref}"

(
  cd "${worktree_dir}"
  pnpm install --offline --frozen-lockfile --reporter=silent
  if [[ -d "${repo_root}/.cache/heavy-assets" ]]; then
    mkdir -p .cache
    ln -sfn "${repo_root}/.cache/heavy-assets" .cache/heavy-assets
  fi
  if [[ -d "${repo_root}/apps/web/public/assets" ]]; then
    ln -sfn "${repo_root}/apps/web/public/assets" apps/web/public/assets
  fi
)

echo "Worktree ready: ${worktree_dir} (branch ${branch_name})"
