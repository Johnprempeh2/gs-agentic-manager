#!/usr/bin/env bash
# List the npm packages that are new, or whose licence changed, between two refs
# (GRE-624). Each line is `ok` (MIT, ISC, BSD-*, Apache-2.0, 0BSD, ...) or `check`
# (GPL, AGPL, LGPL, SSPL, BUSL, unknown, none, anything else). Paste the `check`
# lines on the issue for Harbor.
#
#   scripts/licence-diff.sh <base> <head> [--repo <path>] [--fetch] [--fail-on-check]
#
# --repo <path> reads the refs of another git checkout (default: this one).
# A ref with no pnpm-lock.yaml but a package-lock.json at its root is read from
# that file alone (`git show`; each entry's `license` field), so no install or
# fetch is needed (GRE-8007). Harbor runs it by hand on the npm repos, e.g.
#
#   scripts/licence-diff.sh origin/main HEAD --repo ../greatstone-website
#   scripts/licence-diff.sh <last checked commit> origin/main --repo ../<client portal checkout>
#
# With pnpm-lock.yaml, for each ref it copies only pnpm-lock.yaml, pnpm-workspace.yaml, .npmrc,
# patches/ and the package.json files (`git archive`) into a temp dir and runs
# `pnpm licenses ls --json` there. It never checks out, installs into or writes
# the repository; the temp dir is removed on exit. Licences are read from the
# pnpm store this checkout's node_modules uses (set LICENCE_DIFF_STORE_DIR to
# override). If the store lacks a package of a ref, rerun with --fetch: it runs
# `pnpm fetch --ignore-scripts` in the temp dir, which adds the missing tarballs
# to the pnpm store (a download cache) and nothing else.
#
# Exit 0 whenever the report printed, whatever it says; with --fail-on-check
# (Fork CI, GRE-7023) exit 3 after the report if any line is `check`. Exit 1
# if a ref could not be listed, 2 on bad arguments.
# (Help text ends here.)
set -euo pipefail

FETCH=0
REPO=""
FAIL_ON_CHECK=()
args=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --fetch) FETCH=1; shift ;;
    --repo)
      [ "$#" -ge 2 ] || { echo "--repo needs a path" >&2; exit 2; }
      REPO="$2"; shift 2 ;;
    --fail-on-check) FAIL_ON_CHECK=(--fail-on-check); shift ;;
    -h|--help) sed -n '2,/Help text ends here/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "unknown argument: $1" >&2; exit 2 ;;
    *) args+=("$1"); shift ;;
  esac
done
if [ "${#args[@]}" -ne 2 ]; then
  echo "usage: scripts/licence-diff.sh <base> <head> [--repo <path>] [--fetch] [--fail-on-check]" >&2
  exit 2
fi
BASE="${args[0]}" HEAD="${args[1]}"

HERE="$(cd "$(dirname "$0")" && pwd)"
if [ -n "$REPO" ]; then
  [ -d "$REPO" ] || { echo "error: --repo $REPO is not a directory." >&2; exit 1; }
  cd "$REPO"
fi
ROOT="$(git rev-parse --show-toplevel)"
for ref in "$BASE" "$HEAD"; do
  if ! git rev-parse -q --verify "$ref^{commit}" >/dev/null; then
    echo "error: $ref is not a commit here." >&2
    exit 1
  fi
done

# The pnpm store is only looked up when a ref has pnpm-lock.yaml.
STORE=""
store() {
  [ -z "$STORE" ] || return 0
  STORE="${LICENCE_DIFF_STORE_DIR:-}"
  if [ -z "$STORE" ] && [ -f "$ROOT/node_modules/.modules.yaml" ]; then
    STORE="$(sed -nE 's/^storeDir: *//p' "$ROOT/node_modules/.modules.yaml")"
  fi
  [ -n "$STORE" ] || STORE="$(cd "$ROOT" && pnpm store path)"
}

TMP="$(mktemp -d "${GSAM_RUN_SCRATCH_DIR:-${TMPDIR:-/tmp}}/licence-diff.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

# $1 ref, $2 name: writes $TMP/$2.json.
list() {
  local dir="$TMP/$2" files
  mkdir -p "$dir"
  files="$(git ls-tree -r --name-only "$1" \
    | grep -E '(^|/)package\.json$|^pnpm-lock\.yaml$|^pnpm-workspace\.yaml$|^\.npmrc$|^patches/|^package-lock\.json$' \
    | grep -v 'node_modules/' || true)"
  if ! printf '%s\n' "$files" | grep -qx 'pnpm-lock.yaml'; then
    if printf '%s\n' "$files" | grep -qx 'package-lock.json'; then
      git show "$1:package-lock.json" >"$TMP/$2.lock.json"
      if ! node "$HERE/licence-diff.mjs" --from-package-lock "$TMP/$2.lock.json" >"$TMP/$2.json" 2>"$TMP/$2.err"; then
        echo "error: could not read package-lock.json of $1:" >&2; sed -n '1,20p' "$TMP/$2.err" >&2; exit 1
      fi
      return 0
    fi
    echo "{}" > "$TMP/$2.json"
    echo "warning: $1 has no pnpm-lock.yaml or package-lock.json; treated as no packages" >&2
    return 0
  fi
  store
  files="$(printf '%s\n' "$files" | grep -vx 'package-lock.json' || true)"
  # shellcheck disable=SC2086
  git archive "$1" -- $files | tar -x -C "$dir"
  if [ "$FETCH" -eq 1 ]; then
    (cd "$dir" && npm_config_store_dir="$STORE" pnpm fetch --ignore-scripts >"$TMP/$2.err" 2>&1) || {
      echo "error: pnpm fetch failed for $1:" >&2; tail -5 "$TMP/$2.err" >&2; exit 1; }
  fi
  if ! (cd "$dir" && npm_config_store_dir="$STORE" pnpm licenses ls --json >"$TMP/$2.json" 2>"$TMP/$2.err"); then
    echo "error: pnpm licenses ls failed for $1:" >&2
    sed -n '1,20p' "$TMP/$2.json" "$TMP/$2.err" >&2
    if grep -q MISSING_PACKAGE_INDEX_FILE "$TMP/$2.json" "$TMP/$2.err"; then
      echo "the pnpm store ($STORE) lacks a package of $1; rerun with --fetch" >&2
    fi
    exit 1
  fi
}

list "$BASE" base
list "$HEAD" head
node "$HERE/licence-diff.mjs" "$TMP/base.json" "$TMP/head.json" \
  "$BASE ($(git rev-parse --short "$BASE"))" "$HEAD ($(git rev-parse --short "$HEAD"))" ${FAIL_ON_CHECK[@]+"${FAIL_ON_CHECK[@]}"}
