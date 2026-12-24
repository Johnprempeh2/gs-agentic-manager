#!/usr/bin/env bash
# Installer check after a release (GRE-9849, register row 934): one pass or
# fail for the installer files of a live-* tag.
#
#   scripts/greatstone-installer-check.sh <tag>
#
# Prints one line:
#   pass                    the newest "Release assets" run for <tag> is a
#                           success and the release lists every expected file
#   fail: <reason>          no run, run failed, run still running, release
#                           missing, or "N of M assets (missing: ...)"
# Exit 0 on pass, 1 on fail, 2 when gh (or reading the workflow) fails.
#
# The expected files come from .github/workflows/release-assets.yml: the
# runner job's matrix "asset:" names plus the plain file names on its
# `gh release upload` line (6 today). Add a file there and this check expects
# it too.
#
# Read-only. It runs only `gh run list` and `gh release view`; it never reruns
# a workflow or uploads a file.
#
#   GSAM_INSTALLER_REPO      GitHub repo (default Johnprempeh2/gs-agentic-manager)
#   GSAM_INSTALLER_WORKFLOW  workflow file to read the expected files from
set -uo pipefail

REPO="${GSAM_INSTALLER_REPO:-Johnprempeh2/gs-agentic-manager}"
WORKFLOW="${GSAM_INSTALLER_WORKFLOW:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.github/workflows/release-assets.yml}"

error() { printf 'installer-check: %s\n' "$*" >&2; exit 2; }
fail() { printf 'fail: %s\n' "$*"; exit 1; }

[ $# -eq 1 ] && [ -n "$1" ] || error "usage: greatstone-installer-check.sh <tag>"
TAG="$1"

# expected_assets: one file name per line, sorted.
expected_assets() {
  {
    sed -n 's/.*[{,] *asset: *\([^ ,}]*\).*/\1/p' "$WORKFLOW"
    sed -n 's/.*gh release upload "\$TAG" //p' "$WORKFLOW" | tr ' ' '\n' | grep -v -e '^-' -e '\*' -e '^$'
  } | sort -u
}
[ -r "$WORKFLOW" ] || error "cannot read $WORKFLOW"
EXPECTED="$(expected_assets)"
[ -n "$EXPECTED" ] || error "no expected assets found in $WORKFLOW"
TOTAL="$(printf '%s\n' "$EXPECTED" | wc -l | tr -d ' ')"

# The newest "Release assets" run for the tag (gh lists newest first).
if ! run="$(gh run list -R "$REPO" -w "Release assets" --branch "$TAG" --limit 1 \
  --json status,conclusion,databaseId --jq '.[] | "\(.databaseId) \(.status) \(.conclusion)"' 2>&1)"; then
  error "gh run list: $run"
fi
[ -n "$run" ] || fail "no Release assets run for $TAG"
read -r id status conclusion <<<"$run"
[ "$status" = completed ] || fail "Release assets run $id still $status"
[ "$conclusion" = success ] || fail "Release assets run $id $conclusion"

if ! names="$(gh release view "$TAG" -R "$REPO" --json assets --jq '.assets[].name' 2>&1)"; then
  case "$names" in
    *"release not found"*) fail "no release for $TAG" ;;
    *) error "gh release view: $names" ;;
  esac
fi
missing="$(comm -23 <(printf '%s\n' "$EXPECTED") <(printf '%s\n' "$names" | sort -u) | paste -sd, - | sed 's/,/, /g')"
if [ -n "$missing" ]; then
  have=$((TOTAL - $(printf '%s\n' "$missing" | tr ',' '\n' | wc -l | tr -d ' ')))
  fail "$have of $TOTAL assets (missing: $missing)"
fi
echo pass
