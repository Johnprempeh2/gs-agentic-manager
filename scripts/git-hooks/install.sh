#!/usr/bin/env bash
# Install the Greatstone commit, push and tag-delete guards into the shared
# hooks dir of the repo that holds the given worktree (default: the current
# directory). All worktrees share that dir, so one install covers every agent
# worktree. Safe to run repeatedly and from concurrent provisions. It never replaces a hook that
# is not ours, and it does nothing when core.hooksPath points elsewhere.
#
# The hooks come from origin/main when that ref has them, not from this
# worktree: every worktree shares the one hooks dir, so an old branch must not
# roll the guards back and an unmerged branch must not install its draft for
# every run (GRE-9473). Set GSAM_GIT_HOOKS_REF to use another ref, or to an
# empty value to use the files next to this script.
#
#   install.sh [worktree]          install or refresh the guards
#   install.sh --check [worktree]  only warn when an installed guard is missing
#                                  or differs; never changes anything, exits 0
set -euo pipefail

mode=install
if [ "${1:-}" = "--check" ]; then
  mode=check
  shift
fi
worktree="${1:-.}"
source_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
marker="Local guard for the Greatstone repo"
names="pre-commit pre-push reference-transaction"

if [ -n "$(git -C "$worktree" config --get core.hooksPath || true)" ]; then
  echo "git-hooks: core.hooksPath is set; Greatstone guards not installed." >&2
  exit 0
fi

hooks_dir="$(cd "$worktree" && cd "$(git rev-parse --git-common-dir)" && pwd -P)/hooks"

source_ref="${GSAM_GIT_HOOKS_REF-origin/main}"
if [ -n "$source_ref" ] && ! git -C "$worktree" rev-parse --verify -q "$source_ref^{commit}" >/dev/null; then
  source_ref=""
fi
source_label="${source_ref:-$source_dir}"

# Write the tracked guard $1 to file $2. Fails when the source has no such hook.
read_source() {
  if [ -n "$source_ref" ]; then
    git -C "$worktree" show "$source_ref:scripts/git-hooks/$1" >"$2" 2>/dev/null
  else
    cp "$source_dir/$1" "$2"
  fi
}

if [ "$mode" = check ]; then
  scratch="$(mktemp)"
  trap 'rm -f "$scratch"' EXIT
  for name in $names; do
    read_source "$name" "$scratch" || continue
    target="$hooks_dir/$name"
    if [ ! -e "$target" ]; then
      echo "git-hooks: warning: $name guard is not installed in $hooks_dir; run scripts/git-hooks/install.sh." >&2
    elif ! grep -q "$marker" "$target"; then
      continue
    elif ! cmp -s "$scratch" "$target"; then
      echo "git-hooks: warning: $target differs from $source_label (stale guard); run scripts/git-hooks/install.sh." >&2
    fi
  done
  exit 0
fi

mkdir -p "$hooks_dir"

for name in $names; do
  target="$hooks_dir/$name"

  if [ -e "$target" ] && ! grep -q "$marker" "$target"; then
    echo "git-hooks: $target exists and is not the Greatstone guard; left unchanged." >&2
    continue
  fi

  tmp="$(mktemp "$hooks_dir/.$name.XXXXXX")"
  if ! read_source "$name" "$tmp"; then
    rm -f "$tmp"
    echo "git-hooks: $source_label has no $name guard; left unchanged." >&2
    continue
  fi
  if [ -e "$target" ] && cmp -s "$tmp" "$target"; then
    rm -f "$tmp"
    continue
  fi
  chmod 755 "$tmp"
  mv -f "$tmp" "$target"
  echo "git-hooks: installed $name guard at $target"
done
