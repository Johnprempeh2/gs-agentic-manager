#!/usr/bin/env bash
# Install the Greatstone commit, push and tag-delete guards into the shared
# hooks dir of the repo that holds the given worktree (default: the current
# directory). All worktrees share that dir, so one install covers every agent
# worktree. Safe to run repeatedly and from concurrent provisions. It never replaces a hook that
# is not ours, and it does nothing when core.hooksPath points elsewhere.
set -euo pipefail

worktree="${1:-.}"
source_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
marker="Local guard for the Greatstone repo"

if [ -n "$(git -C "$worktree" config --get core.hooksPath || true)" ]; then
  echo "git-hooks: core.hooksPath is set; Greatstone guards not installed." >&2
  exit 0
fi

hooks_dir="$(cd "$worktree" && cd "$(git rev-parse --git-common-dir)" && pwd -P)/hooks"
mkdir -p "$hooks_dir"

for name in pre-commit pre-push reference-transaction; do
  source_hook="$source_dir/$name"
  target="$hooks_dir/$name"

  if [ -e "$target" ] && ! grep -q "$marker" "$target"; then
    echo "git-hooks: $target exists and is not the Greatstone guard; left unchanged." >&2
    continue
  fi
  if [ -e "$target" ] && cmp -s "$source_hook" "$target"; then
    continue
  fi

  tmp="$(mktemp "$hooks_dir/.$name.XXXXXX")"
  cp "$source_hook" "$tmp"
  chmod 755 "$tmp"
  mv -f "$tmp" "$target"
  echo "git-hooks: installed $name guard at $target"
done
