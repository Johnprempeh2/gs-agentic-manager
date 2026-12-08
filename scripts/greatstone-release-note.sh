#!/usr/bin/env bash
# List the pull requests merged since the last live tag, for the release note
# (see doc/GREATSTONE-WAY-OF-WORKING.md, "Releasing").
#
#   scripts/greatstone-release-note.sh <last-live-tag> [ref] [--no-gh] [--no-app]
#
# One line per merge on the first-parent history of <ref> (default origin/main)
# after <last-live-tag>: the pull request, the GRE id, the title and the
# issue's "Done when" items. A pull request with no GRE id in its title or
# branch name is flagged "NO GRE ID" and gets a "What to check" taken from the
# pull request's test plan ("Test plan", "Tests", "Testing", "How to test" or
# "Verification" heading); these are listed under "Direct from John's
# sessions:", grouped by branch. A commit on main with no pull request is
# flagged "NO PR".
#
# Each merge's own diff (sha^1..sha) goes through bigChange() from
# scripts/greatstone-local-ci.mjs (migrations, auth/permissions, release
# scripts, CI files, more than 1,000 lines). Merges that trip it are marked
# "BIG: <triggers>" and listed first under "Big changes:"; the rest follow
# under "Other merges:". With no big change and no pull request without a GRE
# id the output has no headings.
#
# Read-only. It runs only `git log` / `git diff` / `git rev-parse`, `node` (for
# bigChange()), `gh pr view` (for the branch of a squash merge and the test
# plan of a pull request with no GRE id; --no-gh skips it) and `curl` GET on /api/issues/<id> (for "Done when"; --no-app skips it).
# It never writes to git, GitHub or the app.
#
# App to read: GSAM_API_URL with GSAM_API_KEY when set (agent runs), else
# GSAM_LIVE_URL (default http://localhost:3100) with the board key in
# GSAM_LIVE_BOARD_KEY_FILE (default ~/GSAM/release-board-key) when it exists.
set -euo pipefail

PREFIX="${GSAM_COMPANY_PREFIX:-GRE}"
REPO="${GSAM_GITHUB_REPO:-Johnprempeh2/gs-agentic-manager}"
USE_GH=1
USE_APP=1
ARGS=()
for a in "$@"; do
  case "$a" in
    --no-gh) USE_GH=0 ;;
    --no-app) USE_APP=0 ;;
    -h|--help) sed -n '2,31p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "unknown option: $a" >&2; exit 2 ;;
    *) ARGS+=("$a") ;;
  esac
done
if [ "${#ARGS[@]}" -lt 1 ] || [ "${#ARGS[@]}" -gt 2 ]; then
  echo "usage: greatstone-release-note.sh <last-live-tag> [ref] [--no-gh] [--no-app]" >&2
  exit 2
fi
SINCE="${ARGS[0]}"
UNTIL="${ARGS[1]:-origin/main}"
git rev-parse --verify --quiet "$SINCE^{commit}" >/dev/null || { echo "unknown tag or ref: $SINCE" >&2; exit 2; }
git rev-parse --verify --quiet "$UNTIL^{commit}" >/dev/null || { echo "unknown ref: $UNTIL" >&2; exit 2; }

API_BASE=""
AUTH=""
if [ "$USE_APP" = 1 ]; then
  if [ -n "${GSAM_API_URL:-}" ]; then
    API_BASE="${GSAM_API_URL%/}"; API_BASE="${API_BASE%/api}"
    AUTH="${GSAM_API_KEY:-}"
  else
    API_BASE="${GSAM_LIVE_URL:-http://localhost:3100}"
    user_home="$(perl -e 'print((getpwuid($<))[7])' 2>/dev/null || true)"
    key_file="${GSAM_LIVE_BOARD_KEY_FILE:-${GSAM_ROOT:-${user_home:-$HOME}/GSAM}/release-board-key}"
    [ -r "$key_file" ] && AUTH="$(tr -d '[:space:]' <"$key_file")"
  fi
fi

gre_id() { grep -oE "${PREFIX}-[0-9]+" <<<"$1" | head -n1 || true; }

# "Done when" items of an issue description, joined with "; ". Takes a
# "**Done when** (note):" heading with a list under it, and "Done when: text".
done_when() {
  awk '
    !on && /^[[:space:]]*(#+[[:space:]]*)?(\*\*)?Done when/ {
      on = 1
      rest = $0
      sub(/^[[:space:]]*(#+[[:space:]]*)?(\*\*)?Done when(\*\*)?:?(\*\*)?:?[[:space:]]*/, "", rest)
      if (rest != "" && rest !~ /^\(/) items[++n] = rest
      next
    }
    on && /^[[:space:]]*$/ { if (n) exit; next }
    on && /^[[:space:]]*([-*]|[0-9]+\.)[[:space:]]+/ { sub(/^[[:space:]]*([-*]|[0-9]+\.)[[:space:]]+(\[[ xX]\][[:space:]]+)?/, ""); items[++n] = $0; next }
    on { if (n) exit; on = 0 }
    END { for (i = 1; i <= n; i++) printf "%s%s", (i > 1 ? "; " : ""), items[i] }
  '
}

issue_done_when() {
  local id="$1" body
  [ "$USE_APP" = 1 ] || { printf '(app not read)'; return; }
  local hdr=()
  [ -n "$AUTH" ] && hdr=(-H "Authorization: Bearer $AUTH")
  body="$(curl -sf --max-time 10 ${hdr[@]+"${hdr[@]}"} "$API_BASE/api/issues/$id" 2>/dev/null)" || { printf '(issue not read)'; return; }
  local text
  text="$(jq -r '.description // ""' <<<"$body" | done_when)"
  printf '%s' "${text:-(no Done when in issue)}"
}

# Test plan items of a pull request body, joined with "; ": the list items (or
# text lines) under a "Test plan" / "Tests" / "Testing" / "How to test" /
# "Verification" heading, up to the next heading.
test_plan() {
  tr -d '\r' | awk '
    function heading(l) { return l ~ /^[[:space:]]*(#+[[:space:]]|\*\*[^*]+\*\*:?[[:space:]]*$)/ }
    !on && heading($0) && tolower($0) ~ /(^|[^a-z])(test plan|tests|testing|how to test|verification)([^a-z]|$)/ { on = 1; next }
    on && heading($0) { exit }
    on && /^[[:space:]]*$/ { next }
    on && /^[[:space:]]*([-*]|[0-9]+\.)[[:space:]]+/ { sub(/^[[:space:]]*([-*]|[0-9]+\.)[[:space:]]+(\[[ xX]\][[:space:]]+)?/, ""); items[++n] = $0; next }
    on { sub(/^[[:space:]]+/, ""); text[++t] = $0 }
    END {
      if (n) for (i = 1; i <= n; i++) printf "%s%s", (i > 1 ? "; " : ""), items[i]
      else for (i = 1; i <= t; i++) printf "%s%s", (i > 1 ? " " : ""), text[i]
    }
  '
}

pr_what_to_check() {
  local pr="$1" body text
  [ "$USE_GH" = 1 ] || { printf '(PR not read)'; return; }
  body="$(gh pr view "$pr" --repo "$REPO" --json body --jq .body 2>/dev/null)" || { printf '(PR not read)'; return; }
  text="$(test_plan <<<"$body")"
  printf '%s' "${text:-no test plan in the PR}"
}

# Big-change triggers of one commit's own diff, joined with ", "; empty if none.
HERE="$(cd "$(dirname "$0")" && pwd)"
big_triggers() {
  # Path via the environment: an argv path would trip that module's main() guard.
  git diff --numstat --no-renames "$1^1" "$1" | LOCAL_CI="$HERE/greatstone-local-ci.mjs" node --input-type=module -e '
    const { bigChange, parseNumstat } = await import(process.env.LOCAL_CI);
    let text = "";
    for await (const chunk of process.stdin) text += chunk;
    process.stdout.write(bigChange(parseNumstat(text)).triggers.map((t) => t.name).join(", "));
  '
}

count=0
flagged=0
big_lines=()
other_lines=()
# Pull requests with no GRE id that are not big: one line each, with its branch
# in the parallel array, printed grouped by branch.
direct_lines=()
direct_branches=()
while IFS=$'\x1f' read -r -d $'\x1e' sha subject body; do
  sha="${sha#$'\n'}"
  [ -n "$sha" ] || continue
  pr="" branch="" title="$subject"
  if [[ "$subject" =~ ^Merge\ pull\ request\ \#([0-9]+)\ from\ [^/[:space:]]+/([^[:space:]]+) ]]; then
    pr="${BASH_REMATCH[1]}"; branch="${BASH_REMATCH[2]}"
    first="$(awk 'NF { print; exit }' <<<"$body")"
    title="${first:-$branch}"
  elif [[ "$subject" =~ ^(.*)\ \(\#([0-9]+)\)$ ]]; then
    title="${BASH_REMATCH[1]}"; pr="${BASH_REMATCH[2]}"
    if [ "$USE_GH" = 1 ]; then
      branch="$(gh pr view "$pr" --repo "$REPO" --json headRefName --jq .headRefName 2>/dev/null || true)"
    fi
  fi
  count=$((count + 1))
  id="$(gre_id "$title")"
  [ -n "$id" ] || id="$(gre_id "$branch")"
  ref="${pr:+#$pr}"; ref="${ref:-commit ${sha:0:9}}"
  big="$(big_triggers "$sha")"
  mark="${big:+BIG: $big }"
  if [ -z "$pr" ]; then
    flagged=$((flagged + 1))
    line="$(printf -- '- %s %sNO PR %s' "$ref" "$mark" "$title")"
  elif [ -z "$id" ]; then
    flagged=$((flagged + 1))
    line="$(printf -- '- %s %sNO GRE ID %s (branch: %s) — What to check: %s' "$ref" "$mark" "$title" "${branch:-unknown}" "$(pr_what_to_check "$pr")")"
    if [ -z "$big" ]; then
      direct_lines+=("$line"); direct_branches+=("${branch:-unknown}")
      continue
    fi
  else
    line="$(printf -- '- %s %s%s %s — Done when: %s' "$ref" "$mark" "$id" "$title" "$(issue_done_when "$id")")"
  fi
  if [ -n "$big" ]; then big_lines+=("$line"); else other_lines+=("$line"); fi
done < <(git log --first-parent --reverse --format='%H%x1f%s%x1f%b%x1e' "$SINCE..$UNTIL")

if [ "${#big_lines[@]}" -gt 0 ]; then
  printf 'Big changes:\n'
  printf '%s\n' "${big_lines[@]}"
fi
if [ "${#other_lines[@]}" -gt 0 ]; then
  if [ "${#big_lines[@]}" -gt 0 ]; then printf '\nOther merges:\n'
  elif [ "${#direct_lines[@]}" -gt 0 ]; then printf 'Other merges:\n'
  fi
  printf '%s\n' "${other_lines[@]}"
fi
if [ "${#direct_lines[@]}" -gt 0 ]; then
  if [ "${#big_lines[@]}" -gt 0 ] || [ "${#other_lines[@]}" -gt 0 ]; then printf '\n'; fi
  printf "Direct from John's sessions:\n"
  seen=" "
  for b in "${direct_branches[@]}"; do
    case "$seen" in *" $b "*) continue ;; esac
    seen="$seen$b "
    printf -- '- branch %s:\n' "$b"
    for i in "${!direct_lines[@]}"; do
      if [ "${direct_branches[$i]}" = "$b" ]; then printf '  %s\n' "${direct_lines[$i]}"; fi
    done
  done
fi

printf '%d merged since %s (to %s); %d flagged.\n' "$count" "$SINCE" "$UNTIL" "$flagged"
