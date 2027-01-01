#!/usr/bin/env bash
# List the upstream (`paperclipai/paperclip`) commits we have not yet taken or skipped
# (see doc/GREATSTONE-WAY-OF-WORKING.md, "Taking upstream code").
#
#   scripts/upstream-pending.sh [--upstream <ref>] [--main <ref>] [--base <sha>] [--count] [--clash]
#                               [--advisories | --advisories-only] [--adapt-only] [--revisit] [--watch]
#                               [--today <YYYY-MM-DD>] [--sorted <file>] [--check]
#                               [--not-live [--now <unix seconds>]]
#   scripts/upstream-pending.sh --sort-append <file>
#   scripts/upstream-pending.sh --check-range <range>
#
# Upstream commits in <base>..<upstream> (default 01d9a1218..refs/upstream/master),
# minus:
#   - commits already in <main> (a sync merge brought them in); the header
#     names the newest of them as "Synced to",
#   - commits named in an `Upstream-Commit: <sha> taken|partial` line in any
#     commit message in <base>..<main> (default origin/main, else main),
#   - commits whose subject ends in "(#<PR>)" for a PR named in an
#     `Upstream-PR: #<PR> taken|partial` line (a port from an open upstream PR:
#     upstream merges it later as a new squash commit, so the sha would not match),
#   - commits and PRs listed in doc/upstream-taken.txt,
#   - commits listed in doc/upstream-skipped.txt,
#   - commits `git cherry` finds as identical patches on <main>.
# Security-looking commits are listed first. A `partial` commit leaves the
# list, but is shown under "Partial" until a `taken` line or a skip line
# closes it. "Partial undecided: N, oldest X days." counts those with no line in
# doc/upstream-adapt.txt. Each one shows "partial since <date>", the day our port
# landed on <main> (the newest port counts), and "[security]" when it is
# security-looking. One that missed 2 Monday syncs (the landing day and --today
# do not count) gets "[due for a decision]": send it to Beacon once for take or
# skip (GRE-10621).
#
# Read-only. It runs only `git log`, `git rev-parse`, `git cherry` and (with
# --clash) `git merge-tree`. It never fetches: refresh the upstream ref first with
#   git fetch https://github.com/paperclipai/paperclip.git master:refs/upstream/master
# --count prints only the number of pending commits.
# --clash adds "clean" or "conflict: <files>" to each listed commit: the result of
# cherry-picking it alone onto <main>, by `git merge-tree` (git 2.40+). No worktree,
# index or ref change.
# A commit that adds a migration (packages/db/src/migrations/NNNN_*.sql) gets
# "[migration: NNNN clash]" when <main> has its own NNNN_*.sql, else "NNNN free".
# Different file names merge without a conflict, so --clash does not see it.
# Renumber steps: doc/DATABASE.md, "Taking upstream migrations".
# --advisories also reads upstream's security advisories (`gh api`, read-only)
# and compares them with doc/upstream-advisories.txt. It prints NEW (not in the
# file), CHANGED (updated_at moved) and OPEN (verdict still `check`) lines, and
# lists a pending commit as security when an advisory names its sha or PR
# number. Needs `gh` and `node`. Findings do not change the exit code.
# --advisories-only prints only that report, plus a "NAMES <ghsa> <sha|#PR>..."
# line for each advisory that names commits. It skips the commit walk and
# needs no upstream ref: use it for the
# daily check, and the full --advisories report for the Monday sync.
# doc/upstream-adapt.txt lists commits Beacon decided to adapt (port by hand).
# A pending commit listed there gets "adapt (since <date>) <task>", and the
# header says "Carried adapt: N, oldest X days." so it cannot drop out of view.
# --adapt-only prints only that header and the carried lines (no commit walk
# and no trailer warnings, for the daily note). --today sets the day the age is counted to. It also
# reads each carried row's task status from the GSAM API (GSAM_API_URL and
# GSAM_API_KEY, read-only GET) and adds "orphan adapt: N rows on a closed task
# (<task>, ...)" when a task is done or cancelled; nothing when all are open.
# With --clash, a conflicting file that an older skipped commit (in
# doc/upstream-skipped.txt) touched gets "(skipped <sha>, ...)": the skip may be
# why the commit does not apply.
# --revisit prints only the skip lines that say "revisit", each followed by the
# pending commits that touch the same files ("[shares: <files>]").
# doc/upstream-watch.txt lists upstream pull requests we watch for security
# before they merge: "#<PR> <YYYY-MM-DD added> <reason>". A pending commit whose
# subject ends in "(#<PR>)" for a listed PR goes under "Security-looking" with
# "[watch: <reason>]". Remove the line when that commit is taken or skipped.
# --watch prints only the watched PRs that are not merged yet ("#<PR> <state>
# opened <YYYY-MM-DD> <N>d <date> <reason> -- <title>"), read with `gh pr view`
# (read-only), and a "MERGED" line for each one merged but still in the file.
# A PR closed without merge gets "CLOSED #<PR> -- remove the line" instead and
# counts only in "Watch closed: N" (GRE-9307). Then "Watch over 7 days: N, oldest X days" (open PRs opened more than 7 days
# before --today) for the daily note, and "To Beacon (no decision yet): #<PR> ..."
# for those with no "decided #<PR> <YYYY-MM-DD> port|wait|not-ours <task>" line
# in doc/upstream-watch.txt. Send each to Beacon once, then add that line.
# No commit walk, no upstream ref; always exits 0. Use it for the daily note.
# --sorted <file> reads the daily check's verdicts (the "upstream-sort" document
# on GRE-82, saved to a file): "<sha> <YYYY-MM-DD> take|adapt|skip <reason>",
# a later line for the same sha wins. Each listed commit gets
# "[sorted: <verdict> <date> <reason>]" and the header adds "Unsorted: N." (the
# pending commits with no verdict). A malformed line gets a warning and is
# ignored. The Monday sync moves the skip lines into doc/upstream-skipped.txt.
# A "sorted-through <sha> <YYYY-MM-DD> <task> [note]" line in that file is the
# baseline: commits at or before <sha> (its ancestors) that have no verdict line
# get "[sorted: through <sha> <date> <task>]" and are not counted as unsorted.
# The header then adds "Sorted through: <sha> (<date>, <task>)."; the last
# such line wins.
# A line in doc/upstream-adapt.txt whose commit is already skipped or taken
# (skip file, taken file or a `taken` trailer) is stale: every run warns
# "in adapt and skipped/taken: <sha>" on stderr. A line whose sha a commit
# subject on <main> names as "upstream <sha>" (a port without the
# Upstream-Commit line) gets "ported but still listed: <sha>". An
# Upstream-Commit or Upstream-PR line on <main> with no taken|partial word (bare,
# or "adapted") does not count: it gets "no taken|partial word: <our commit>
# <line>", unless a doc/upstream-taken.txt row names <our commit> or the taken
# or skip files already record its sha. A commit on <main> with a line that is
# github.com/paperclipai/paperclip/pull/<N> on its own (an optional label such as
# "Upstream:" before it; not a link inside prose) but no Upstream-Commit or
# Upstream-PR line gets "port with no trailer: <our commit> #<N>", unless a
# doc/upstream-taken.txt row names <our commit>. --check prints only those lines
# on stdout, exits 1 when there is one, and needs no upstream ref (the shas are
# compared as recorded, by prefix).
# Any other run but --adapt-only that prints a "no taken|partial word" or "port with no
# trailer" warning exits 2 when it would exit 0, so a sync cannot ship with one.
# --not-live prints one line for the daily note: the merged "Security sync" pull
# requests on <main> (first-parent commits whose message says "security sync")
# that the newest live-* tag (by version sort) does not contain, as
# "Security not live: #<PR> (merged <d Mon HH:MM> UTC, <N> h), ..." or
# "Security not live: 0". With no live-* tag it says so. Needs no upstream
# ref; always exits 0. --now sets the time the hours are counted to.
# --watch-diff <branch> compares doc/upstream-watch.txt on <branch> (the GRE-82
# branch) with the file here (the sync PR branch). It prints each watch or
# decided line on <branch> that is not here (spaces collapsed), then "Watch
# lines missing: N". A decided line counts as here when a decided line for the
# same PR has the same or a later date here. It also reads the file on each
# origin/*upstream-check branch with a commit in the 14 days to --today, and
# prints each watch or decided line there that is on none of here, <branch> and
# --main (default origin/main) and was never removed there, as
# "<line>  [only on <branch>, ...]", with the same decided-line rule; these
# count in N. Exits 2 when N > 0, else 0. Run it
# before each sync PR (after git fetch origin):
# a sync that takes only some of the GRE-82 lines must not drop the others.
# --sort-append <file> adds the lines in <file> (verdict or sorted-through lines,
# as for --sorted) to the "upstream-sort" document on GRE-82, just before its
# last closing ``` fence, so they stay inside the code block. It reads the
# document (GET), then saves it (PUT) with baseRevisionId, by the GSAM API
# (GSAM_API_URL and GSAM_API_KEY). A line already in the document is not added
# again. Exit 2, nothing written: no closing fence, a malformed line or no line.
# Exit 3, nothing written: the document changed between the read and the save
# (409); read the new revision and check it before you run it again. Needs no
# git. --sort-issue <id> and --sort-key <key> change the document (for tests).
# --check-range <range> (GRE-9008) runs the "no taken|partial word" check on
# the commits in <range> only (for example origin/main..HEAD), for CI on a port
# pull request. It prints "no taken|partial word: <commit> <line>" for each
# Upstream-Commit or Upstream-PR line with no taken|partial word and exits 1,
# or prints "ok: ..." and exits 0. A commit with no Upstream line passes. The
# taken and skip files do not excuse a line here: a new commit must be right.
# When the upstream ref exists (GRE-10036), it also prints "not on upstream
# master: <commit> <sha>" and exits 1 for each Upstream-Commit sha that is not
# an ancestor of it (for example the head sha of an open upstream PR; a port of
# an open PR uses only "Upstream-PR: #<PR> taken|partial"). With no upstream
# ref, that check is skipped.
set -euo pipefail

BASE="01d9a1218"
UPSTREAM="refs/upstream/master"
MAIN=""
COUNT_ONLY=0
CLASH=0
ADVISORIES=0
ADVISORIES_ONLY=0
ADAPT_ONLY=0
REVISIT=0
WATCH_ONLY=0
TODAY="$(date +%Y-%m-%d)"
SORTED_FILE=""
CHECK=0
NOT_LIVE=0
NOW=""
WATCH_DIFF=""
SORT_APPEND=""
SORT_ISSUE="GRE-82"
SORT_KEY="upstream-sort"
CHECK_RANGE=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --upstream) UPSTREAM="$2"; shift 2 ;;
    --main) MAIN="$2"; shift 2 ;;
    --base) BASE="$2"; shift 2 ;;
    --count) COUNT_ONLY=1; shift ;;
    --clash) CLASH=1; shift ;;
    --advisories) ADVISORIES=1; shift ;;
    --advisories-only) ADVISORIES=1; ADVISORIES_ONLY=1; shift ;;
    --adapt-only) ADAPT_ONLY=1; shift ;;
    --revisit) REVISIT=1; shift ;;
    --watch) WATCH_ONLY=1; shift ;;
    --today) TODAY="$2"; shift 2 ;;
    --sorted) SORTED_FILE="$2"; shift 2 ;;
    --check) CHECK=1; shift ;;
    --not-live) NOT_LIVE=1; shift ;;
    --now) NOW="$2"; shift 2 ;;
    --watch-diff) WATCH_DIFF="$2"; shift 2 ;;
    --sort-append) SORT_APPEND="$2"; shift 2 ;;
    --sort-issue) SORT_ISSUE="$2"; shift 2 ;;
    --sort-key) SORT_KEY="$2"; shift 2 ;;
    --check-range) CHECK_RANGE="$2"; shift 2 ;;
    -h|--help) sed -n '2,144p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[ "$ADVISORIES_ONLY" -eq 0 ] || COUNT_ONLY=0

# --sort-append: insert the lines of <file> before the last closing fence of
# the upstream-sort document, then save with baseRevisionId. One GET, at most
# one PUT, no retry.
if [ -n "$SORT_APPEND" ]; then
  if [ ! -f "$SORT_APPEND" ]; then echo "error: --sort-append $SORT_APPEND is not a file" >&2; exit 2; fi
  if [ -z "${GSAM_API_URL:-}" ] || [ -z "${GSAM_API_KEY:-}" ]; then
    echo "error: --sort-append needs GSAM_API_URL and GSAM_API_KEY" >&2
    exit 1
  fi
  api="${GSAM_API_URL%/}"; api="${api%/api}/api/issues/$SORT_ISSUE/documents/$SORT_KEY"
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  headers=(-H "Authorization: Bearer $GSAM_API_KEY" -H "Content-Type: application/json")
  [ -z "${GSAM_RUN_ID:-}" ] || headers+=(-H "X-Paperclip-Run-Id: $GSAM_RUN_ID")
  code="$(curl -sS -o "$work/doc.json" -w '%{http_code}' "${headers[@]}" "$api")" || code="000"
  if [ "$code" != "200" ]; then
    echo "error: GET $SORT_ISSUE/$SORT_KEY returned HTTP $code; nothing written" >&2
    exit 1
  fi
  # Prints the PUT body to $work/put.json and a report on stdout, or a reason
  # on stderr and exit 2 (nothing to write) / 4 (all lines already there).
  set +e
  report="$(node -e '
const fs = require("fs");
const [docFile, linesFile, putFile] = process.argv.slice(1);
const doc = JSON.parse(fs.readFileSync(docFile, "utf8"));
const fail = (msg) => { console.error(msg); process.exit(2); };
const verdict = /^[0-9a-fA-F]{7,40} \d{4}-\d{2}-\d{2} (take|adapt|skip) \S/;
const through = /^sorted-through [0-9a-fA-F]{7,40} \d{4}-\d{2}-\d{2} \S/;
const add = fs.readFileSync(linesFile, "utf8").split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l !== "");
if (add.length === 0) fail(`error: ${linesFile} has no lines; nothing written`);
const bad = add.filter((l) => !verdict.test(l) && !through.test(l));
if (bad.length) fail(`error: not "<sha> <YYYY-MM-DD> take|adapt|skip <reason>" or "sorted-through <sha> <YYYY-MM-DD> <task>"; nothing written:\n${bad.join("\n")}`);
const body = String(doc.body ?? "");
const lines = body.split("\n");
const fences = [];
lines.forEach((l, i) => { if (/^\s*```/.test(l)) fences.push(i); });
const last = fences[fences.length - 1];
if (fences.length < 2 || fences.length % 2 !== 0 || !/^\s*```\s*$/.test(lines[last])) {
  fail("error: the document has no closing ``` fence; nothing written. Fix the document by hand first.");
}
const block = new Set(lines.slice(fences[fences.length - 2] + 1, last));
const unique = [...new Set(add)];
const fresh = unique.filter((l) => !block.has(l));
const already = unique.length - fresh.length;
if (fresh.length === 0) { console.log(`nothing to add: all ${unique.length} lines are already in the document`); process.exit(4); }
lines.splice(last, 0, ...fresh);
fs.writeFileSync(putFile, JSON.stringify({
  title: doc.title ?? null,
  format: doc.format ?? "markdown",
  body: lines.join("\n"),
  baseRevisionId: doc.latestRevisionId,
  changeSummary: `Append ${fresh.length} sort line${fresh.length === 1 ? "" : "s"} (upstream-pending.sh --sort-append)`,
}));
console.log(`${fresh.length} ${already} ${doc.latestRevisionNumber ?? "?"}`);
' "$work/doc.json" "$SORT_APPEND" "$work/put.json")"
  rc=$?
  set -e
  case "$rc" in
    0) ;;
    4) echo "$report"; exit 0 ;;
    *) exit 2 ;;
  esac
  read -r added already rev <<< "$report"
  code="$(curl -sS -o "$work/put-out.json" -w '%{http_code}' -X PUT "${headers[@]}" --data-binary "@$work/put.json" "$api")" || code="000"
  case "$code" in
    200|201)
      newrev="$(node -e 'try{process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).latestRevisionNumber??"?"))}catch{process.stdout.write("?")}' "$work/put-out.json")"
      skipped=""
      [ "$already" = "0" ] || skipped=" Already there, not added: $already."
      echo "Appended $added line(s) to $SORT_ISSUE $SORT_KEY, rev $rev -> $newrev.$skipped"
      exit 0 ;;
    409)
      echo "error: revision conflict (HTTP 409): $SORT_ISSUE $SORT_KEY changed after rev $rev was read. Nothing written, not retried. Read the new revision, check it, then run again." >&2
      exit 3 ;;
    *)
      echo "error: PUT $SORT_ISSUE/$SORT_KEY returned HTTP $code; nothing written: $(head -c 300 "$work/put-out.json" 2>/dev/null)" >&2
      exit 1 ;;
  esac
fi

ROOT="$(git rev-parse --show-toplevel)"
TAKEN_FILE="$ROOT/doc/upstream-taken.txt"
SKIP_FILE="$ROOT/doc/upstream-skipped.txt"
ADAPT_FILE="$ROOT/doc/upstream-adapt.txt"
ADVISORY_FILE="$ROOT/doc/upstream-advisories.txt"
WATCH_FILE="$ROOT/doc/upstream-watch.txt"
ADVISORY_REPO="paperclipai/paperclip"
NL=$'\n'

# "<our full sha> <line>" for each Upstream-Commit or Upstream-PR line with no
# taken|partial word in the messages of the commits in range $1.
bare_trailers() {
  git log --format='%x1e%H%n%B' "$1" | awk '
    /^\036/ { c = substr($0, 2); next }
    /^[[:space:]]*Upstream-(Commit|PR):/ && !/[[:space:]](taken|partial)[[:space:]]*$/ {
      sub(/^[[:space:]]+/, ""); sub(/[[:space:]]+$/, ""); print c, $0
    }'
}

# "<our full sha> <upstream sha>" for each Upstream-Commit line in range $1.
commit_trailer_shas() {
  git log --format='%x1e%H%n%B' "$1" | awk '
    /^\036/ { c = substr($0, 2); next }
    match($0, /^[[:space:]]*Upstream-Commit:[[:space:]]+[0-9a-fA-F]+/) {
      s = substr($0, 1, RLENGTH); sub(/^[[:space:]]*Upstream-Commit:[[:space:]]+/, "", s); print c, s
    }'
}

# --check-range: the bare-line check on <range> only, with no exceptions, and
# (when the upstream ref exists) the Upstream-Commit sha ancestor check.
if [ -n "$CHECK_RANGE" ]; then
  if ! lines="$(bare_trailers "$CHECK_RANGE")"; then
    echo "error: --check-range $CHECK_RANGE is not a commit range here." >&2
    exit 2
  fi
  off=""
  if git rev-parse --verify --quiet "$UPSTREAM^{commit}" >/dev/null; then
    while read -r ours sha; do
      [ -n "$ours" ] || continue
      git merge-base --is-ancestor "$sha" "$UPSTREAM" 2>/dev/null || off+="$ours $sha$NL"
    done <<< "$(commit_trailer_shas "$CHECK_RANGE")"
  fi
  if [ -z "$lines" ] && [ -z "$off" ]; then
    echo "ok: no Upstream-Commit or Upstream-PR line in $CHECK_RANGE lacks taken|partial."
    exit 0
  fi
  if [ -n "$lines" ]; then
    while read -r ours line; do
      echo "no taken|partial word: $(git rev-parse --short "$ours") $line"
    done <<< "$lines"
    echo "Each Upstream-Commit or Upstream-PR line must end in taken or partial (doc/GREATSTONE-WAY-OF-WORKING.md, \"Taking upstream code\")." >&2
  fi
  if [ -n "$off" ]; then
    while read -r ours sha; do
      [ -z "$ours" ] || echo "not on upstream master: $(git rev-parse --short "$ours") $sha"
    done <<< "$off"
    echo "Each Upstream-Commit sha must be on $UPSTREAM. A port of an open upstream PR uses only \"Upstream-PR: #<PR> taken|partial\"." >&2
  fi
  exit 1
fi

# Days since 1970-01-01 for a YYYY-MM-DD date (no `date -d`: BSD and GNU differ).
day_number() {
  local y=$((10#${1:0:4})) m=$((10#${1:5:2})) d=$((10#${1:8:2}))
  [ "$m" -gt 2 ] || y=$((y - 1))
  local era=$((y / 400)) yoe=$((y % 400)) mp=$(((m + 9) % 12))
  local doy=$(((153 * mp + 2) / 5 + d - 1))
  echo $((era * 146097 + (yoe * 365 + yoe / 4 - yoe / 100 + doy) - 719468))
}

# --watch-diff: watch and decided lines on <branch> that the file here lacks.
if [ -n "$WATCH_DIFF" ]; then
  if ! theirs="$(git show "$WATCH_DIFF:doc/upstream-watch.txt" 2>/dev/null)"; then
    echo "error: no doc/upstream-watch.txt on $WATCH_DIFF (fetch it first: git fetch origin)." >&2
    exit 1
  fi
  # The "#<PR> ..." and "decided ..." lines, spaces collapsed. A "#<PR>" line
  # must match exactly. A "decided #<PR> <date>" line is also present when the
  # file here has a decided line for the same PR with the same or a later date
  # (a later Beacon decision replaced it; GRE-9129).
  watch_lines() { awk '/^(#[0-9]|decided[[:space:]])/ { $1 = $1; print }'; }
  missing="$(printf '%s\n' "$theirs" | watch_lines | awk '
    NR == FNR {
      here[$0] = 1
      if ($1 == "decided" && (!($2 in latest) || $3 > latest[$2])) latest[$2] = $3
      next
    }
    $0 in here { next }
    $1 == "decided" && ($2 in latest) && latest[$2] >= $3 { next }
    { print }' <({ [ ! -f "$WATCH_FILE" ] || cat "$WATCH_FILE"; } | watch_lines) -)"
  # The same lines on each origin/*upstream-check branch with a commit in the
  # 14 days to --today that are on none of here, <branch> and main: a daily
  # check can add a line on its own branch that never reaches <branch> (GRE-9698,
  # #26277 on GRE-9331 left out of sync PR #1630). A line once removed on main or
  # <branch> was dropped on purpose (closed, taken or skipped) and is not missing.
  if [ -z "$MAIN" ]; then
    if git rev-parse -q --verify origin/main^{commit} >/dev/null; then MAIN="origin/main"; else MAIN="main"; fi
  fi
  since=$((($(day_number "$TODAY") - 14) * 86400))
  checks=""
  while read -r ref when; do
    [ "$when" -ge "$since" ] || continue
    body="$(git show "$ref:doc/upstream-watch.txt" 2>/dev/null)" || continue
    checks+="$(printf '%s\n' "$body" | watch_lines | sed "s|^|$ref |")$NL"
  done < <(git for-each-ref --format='%(refname:short) %(committerdate:unix)' 'refs/remotes/origin/*upstream-check')
  only="$(printf '%s' "$checks" | awk '
    NR == FNR {
      here[$0] = 1
      if ($1 == "decided" && (!($2 in latest) || $3 > latest[$2])) latest[$2] = $3
      next
    }
    NF < 2 { next }
    {
      line = substr($0, length($1) + 2)
      if (line in here) next
      if ($2 == "decided" && ($3 in latest) && latest[$3] >= $4) next
      if (!(line in refs)) { order[++n] = line; refs[line] = $1 }
      else if (index(", " refs[line] ", ", ", " $1 ", ") == 0) refs[line] = refs[line] ", " $1
    }
    END { for (i = 1; i <= n; i++) print order[i] "  [only on " refs[order[i]] "]" }
  ' <({ [ ! -f "$WATCH_FILE" ] || cat "$WATCH_FILE"; printf '%s\n' "$theirs"; git show "$MAIN:doc/upstream-watch.txt" 2>/dev/null || true
    git log -p --format= "$MAIN" "$WATCH_DIFF" -- doc/upstream-watch.txt 2>/dev/null | sed -n 's/^-\([#d]\)/\1/p' || true
  } | watch_lines) -)"
  [ -z "$only" ] || missing="${missing:+$missing$NL}$only"
  n="$(printf '%s' "$missing" | grep -c . || true)"
  [ "$n" -eq 0 ] || printf '%s\n' "$missing"
  echo "Watch lines missing: $n"
  [ "$n" -eq 0 ] || exit 2
  exit 0
fi

# doc/upstream-watch.txt: "#<PR> <YYYY-MM-DD added> <reason>", and
# "decided #<PR> <YYYY-MM-DD> port|wait|not-ours <task> [note]" for Beacon's
# decision on an open PR over 7 days. WATCH holds "<PR number> <date> <reason>"
# lines; DECIDED holds "<PR number> <decision> <date> <task>" lines (a later
# line for the same PR wins when read).
WATCH=""
DECIDED=""
if [ -f "$WATCH_FILE" ]; then
  while read -r pr since reason; do
    if [ "$pr" = "decided" ]; then
      read -r dpr ddate dverdict dtask _ <<< "$since $reason"
      dpr="${dpr#\#}"
      if [[ "$dpr" =~ ^[0-9]+$ && "$ddate" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] &&
        case "$dverdict" in port|wait|not-ours) true ;; *) false ;; esac; then
        DECIDED="$dpr $dverdict $ddate ${dtask:-?}$NL$DECIDED"
      else
        echo "warning: doc/upstream-watch.txt: bad decided line: decided $since $reason" >&2
      fi
      continue
    fi
    case "$pr" in ''|'#'|'#'[!0-9]*) continue ;; esac
    pr="${pr#\#}"
    if ! [[ "$pr" =~ ^[0-9]+$ ]]; then
      echo "warning: doc/upstream-watch.txt: '$pr' is not a PR number" >&2
      continue
    fi
    WATCH="$WATCH$pr ${since:-?} ${reason:-?}$NL"
  done < "$WATCH_FILE"
fi

# --watch: the watched PRs not merged yet, by `gh pr view` (read-only).
# Each open PR shows "opened <YYYY-MM-DD> <N>d" (UTC date of createdAt, days to
# --today). One open more than 7 days gets "[decided: <decision> <date> <task>]"
# when a decided line names it, else "[to Beacon]": send it to Beacon once for
# port now, wait or not ours, then add the decided line.
if [ "$WATCH_ONLY" -eq 1 ]; then
  today_n="$(day_number "$TODAY")"
  lines=() merged=() closed=() over=0 oldest=0 to_beacon=()
  while read -r pr since reason; do
    [ -n "$pr" ] || continue
    if ! info="$(gh pr view "$pr" --repo "$ADVISORY_REPO" --json state,createdAt,title --jq '.state + " " + .createdAt + " " + .title' 2>/dev/null)"; then
      lines+=("#$pr ? $since $reason -- could not read with gh pr view")
      continue
    fi
    state="${info%% *}" info="${info#* }"
    opened="${info%% *}" title="${info#* }"
    if [ "$state" = "MERGED" ]; then
      merged+=("MERGED #$pr $since $reason -- in the pending list; remove the line when taken or skipped")
      continue
    fi
    if [ "$state" = "CLOSED" ]; then
      closed+=("CLOSED #$pr -- remove the line")
      continue
    fi
    age="" mark=""
    if [[ "$opened" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2} ]]; then
      opened="${opened:0:10}"
      age=$((today_n - $(day_number "$opened")))
      if [ "$state" = "OPEN" ] && [ "$age" -gt 7 ]; then
        over=$((over + 1))
        [ "$age" -le "$oldest" ] || oldest="$age"
        case "$NL$DECIDED" in
          *"$NL$pr "*)
            entry="$NL$DECIDED"; entry="${entry#*"$NL$pr "}"; entry="${entry%%"$NL"*}"
            mark="  [decided: $entry]" ;;
          *) mark="  [to Beacon]"; to_beacon+=("#$pr") ;;
        esac
      fi
      opened="opened $opened ${age}d"
    else
      opened="opened ?"
    fi
    lines+=("#$pr $state $opened $since $reason -- $title$mark")
  done <<< "$WATCH"
  echo "## Watch (${#lines[@]} not merged)"
  [ "${#lines[@]}" -eq 0 ] || printf '%s\n' "${lines[@]}"
  [ "${#merged[@]}" -eq 0 ] || printf '%s\n' "${merged[@]}"
  [ "${#closed[@]}" -eq 0 ] || printf '%s\n' "${closed[@]}"
  echo "Watch closed: ${#closed[@]}"
  if [ "$over" -eq 0 ]; then
    echo "Watch over 7 days: 0"
  else
    echo "Watch over 7 days: $over, oldest $oldest days"
  fi
  if [ "${#to_beacon[@]}" -gt 0 ]; then
    echo "To Beacon (no decision yet): ${to_beacon[*]}"
  fi
  exit 0
fi

# --advisories: upstream advisories against doc/upstream-advisories.txt.
# The node step prints "R <report line>" and "M <ghsa> <sha prefix | #PR>"
# for every commit sha or PR number an advisory names.
# File lines: "<GHSA id> <severity> <updated_at> <verdict> [note]", where the
# verdict is in-base, taken #<PR>, n/a: <reason> or check.
ADVISORY_JS='
const fs = require("fs");
const [file, repo] = process.argv.slice(1);
const list = JSON.parse(fs.readFileSync(0, "utf8"));
const known = new Map();
const bad = [];
if (fs.existsSync(file)) {
  for (const raw of fs.readFileSync(file, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [id, severity, updatedAt, ...rest] = line.split(/\s+/);
    const verdict = rest.join(" ");
    if (!/^(in-base|taken #\d+|n\/a: \S|check)/.test(verdict)) bad.push(`${id} has verdict "${verdict}"`);
    known.set(id, { severity, updatedAt, verdict });
  }
}
const out = [];
const counts = { NEW: 0, CHANGED: 0, OPEN: 0 };
const report = (kind, text) => { counts[kind] += 1; out.push(`R ${kind} ${text}`); };
for (const a of list) {
  const id = a.ghsa_id;
  const head = `${id} ${a.severity} ${a.updated_at}`;
  const mine = known.get(id);
  if (!mine) report("NEW", `${head} ${a.summary}`);
  else if (mine.updatedAt !== a.updated_at) report("CHANGED", `${head} (was ${mine.updatedAt}) ${a.summary}`);
  if (mine && mine.verdict.startsWith("check")) report("OPEN", `${head} ${a.summary}`);
  const text = [a.summary, a.description, ...(a.references || [])].join(" ");
  const tokens = new Set();
  for (const m of text.matchAll(/\b[0-9a-f]{7,40}\b/gi)) {
    if (/[0-9]/.test(m[0]) && /[a-f]/i.test(m[0])) tokens.add(m[0].toLowerCase());
  }
  const pr = new RegExp(`github\\.com/${repo}/pull/(\\d+)|(?:^|[\\s(])#(\\d+)\\b`, "g");
  for (const m of text.matchAll(pr)) tokens.add(`#${m[1] || m[2]}`);
  for (const t of tokens) out.push(`M ${id} ${t}`);
}
for (const b of bad) out.push(`R BAD ${b}`);
out.unshift(`R ## Advisories (${list.length} upstream: ${counts.NEW} new, ${counts.CHANGED} changed, ${counts.OPEN} open)`);
if (list.length >= 100) out.push("R warning: 100 advisories read; the list may be cut. Add paging.");
console.log(out.join("\n"));
'
ADVISORY_REPORT=() ADVISORY_MATCH=()
if [ "$ADVISORIES" -eq 1 ] && [ "$COUNT_ONLY" -eq 0 ]; then
  if ! advisory_json="$(gh api "repos/$ADVISORY_REPO/security-advisories?per_page=100")"; then
    echo "error: could not read $ADVISORY_REPO security advisories with gh api." >&2
    exit 1
  fi
  advisory_out="$(printf '%s' "$advisory_json" | node -e "$ADVISORY_JS" "$ADVISORY_FILE" "$ADVISORY_REPO")"
  while IFS= read -r line; do
    case "$line" in
      "R "*) ADVISORY_REPORT+=("${line#R }") ;;
      "M "*) ADVISORY_MATCH+=("${line#M }") ;;
    esac
  done <<< "$advisory_out"
fi

# --advisories-only: the report and the shas / PRs each advisory names, no commit walk.
if [ "$ADVISORIES_ONLY" -eq 1 ]; then
  printf '%s\n' "${ADVISORY_REPORT[@]}"
  if [ "${#ADVISORY_MATCH[@]}" -gt 0 ]; then
    names="" prev=""
    for entry in "${ADVISORY_MATCH[@]}"; do
      id="${entry%% *}"
      if [ "$id" != "$prev" ]; then names="${names:+$names$NL}NAMES $id"; prev="$id"; fi
      names="$names ${entry#* }"
    done
    printf '%s\n' "$names"
  fi
  exit 0
fi

if [ -z "$MAIN" ]; then
  if git rev-parse -q --verify origin/main^{commit} >/dev/null; then MAIN="origin/main"; else MAIN="main"; fi
fi

# --not-live: merged security syncs on $MAIN that the newest live-* tag lacks.
# Walks the first-parent commits newest first and stops at the first security
# sync the tag contains: every older one is in it too.
if [ "$NOT_LIVE" -eq 1 ]; then
  if ! git rev-parse -q --verify "$MAIN^{commit}" >/dev/null; then
    echo "error: $MAIN is not a commit here." >&2
    exit 1
  fi
  [ -n "$NOW" ] || NOW="$(date +%s)"
  if ! [[ "$NOW" =~ ^[0-9]+$ ]]; then echo "error: --now $NOW is not unix seconds" >&2; exit 2; fi
  live="$(git tag -l 'live-*' --sort=-version:refname | head -n 1)"
  if [ -z "$live" ]; then
    echo "Security not live: unknown, no live-* tag here (fetch tags: git fetch origin --tags)."
    exit 0
  fi
  items=()
  while IFS="$(printf '\037')" read -r sha ct day subject; do
    [ -n "$sha" ] || continue
    if git merge-base --is-ancestor "$sha" "$live"; then break; fi
    pr="$(printf '%s' "$subject" | sed -nE 's/^Merge pull request #([0-9]+).*/\1/p; s/.*\(#([0-9]+)\)[[:space:]]*$/\1/p')"
    [ -n "$pr" ] && pr="#$pr" || pr="$(git rev-parse --short "$sha")"
    items+=("$pr (merged ${day#0} UTC, $(( (NOW - ct) / 3600 )) h)")
  done < <(TZ=UTC git log --first-parent -i --grep='security sync' \
    --date=format-local:'%d %b %H:%M' --format='%H%x1f%ct%x1f%ad%x1f%s' "$BASE..$MAIN")
  if [ "${#items[@]}" -eq 0 ]; then echo "Security not live: 0"; exit 0; fi
  out=""
  for i in "${items[@]}"; do out="${out:+$out, }$i"; done
  echo "Security not live: $out"
  exit 0
fi

for ref in "$UPSTREAM" "$MAIN" "$BASE"; do
  [ "$CHECK" -eq 0 ] || [ "$ref" != "$UPSTREAM" ] || continue
  if ! git rev-parse -q --verify "$ref^{commit}" >/dev/null; then
    echo "error: $ref is not a commit here." >&2
    [ "$ref" = "$UPSTREAM" ] && echo "fetch it first: git fetch https://github.com/paperclipai/paperclip.git master:$UPSTREAM" >&2
    exit 1
  fi
done

# For each line on stdin, the full sha of its field $1, or "-" when one
# `git cat-file --batch-check` for all the lines does not find a commit (it
# answers one line per line). A loop reads it on fd 3, line for line with its
# own input, and calls resolve only for a "-" (same result and warning). One
# `git rev-parse` per row took over 2 minutes on the ~1,800 skip, taken and
# trailer rows (GRE-10153).
full_column() {
  awk -v f="$1" '{ print (NF >= f ? $f : "-") "^{commit}" }' \
    | git cat-file --batch-check='%(objectname) %(objecttype)' 2>/dev/null \
    | awk '{ print (NF == 2 && $2 == "commit") ? $1 : "-" }'
}

# Full sha of a recorded short sha, or empty with a warning.
resolve() {
  local full
  if full="$(git rev-parse -q --verify "$1^{commit}" 2>/dev/null)"; then
    printf '%s\n' "$full"
  else
    echo "warning: $2 names $1, which is not a commit here" >&2
  fi
}

DATE_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
# doc/upstream-adapt.txt: "<sha> <YYYY-MM-DD decided> <task> <note>".
# ADAPT holds "<full sha> <date> <task>" lines.
ADAPT=""
if [ -f "$ADAPT_FILE" ]; then
  while read -r sha since task _; do
    case "$sha" in ''|'#'*) continue ;; esac
    if ! [[ "$since" =~ $DATE_RE ]]; then
      echo "warning: doc/upstream-adapt.txt: $sha has date '$since', not YYYY-MM-DD" >&2
      continue
    fi
    full="$(resolve "$sha" "doc/upstream-adapt.txt")"
    if [ -n "$full" ]; then ADAPT="$ADAPT$full $since ${task:-?}$NL"; fi
  done < "$ADAPT_FILE"
fi

if ! [[ "$TODAY" =~ $DATE_RE ]]; then echo "error: --today $TODAY is not YYYY-MM-DD" >&2; exit 2; fi

# Day number of a YYYY-MM-DD date (days from civil, no `date -d` on macOS).
day_number() {
  local y=$((10#${1:0:4})) m=$((10#${1:5:2})) d=$((10#${1:8:2})) era yoe doy
  [ "$m" -le 2 ] && y=$((y - 1))
  era=$((y / 400)); yoe=$((y - era * 400))
  if [ "$m" -gt 2 ]; then doy=$(((153 * (m - 3) + 2) / 5 + d - 1)); else doy=$(((153 * (m + 9) + 2) / 5 + d - 1)); fi
  echo $((era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy))
}
TODAY_N="$(day_number "$TODAY")"

# Sets MARK to "  adapt (since <date>) <task>" when $1 (full sha) is in ADAPT,
# else to nothing. Counts it in CARRIED and keeps the oldest date in OLDEST.
# Call it outside $(...) so the count stays.
CARRIED=0 OLDEST="" MARK=""
adapt_mark() {
  local entry since
  MARK=""
  case "$NL$ADAPT" in *"$NL$1 "*) ;; *) return 0 ;; esac
  entry="${ADAPT#*"$1 "}"; entry="${entry%%"$NL"*}"
  since="${entry%% *}"
  CARRIED=$((CARRIED + 1))
  if [ -z "$OLDEST" ] || [[ "$since" < "$OLDEST" ]]; then OLDEST="$since"; fi
  MARK="  adapt (since $since) ${entry#* }"
}
carried_line() {
  if [ "$CARRIED" -eq 0 ]; then echo "Carried adapt: 0."; return 0; fi
  echo "Carried adapt: $CARRIED, oldest $((TODAY_N - $(day_number "$OLDEST"))) days."
}

# Sets MARK to "  partial since <date>" for the partial commit $1 (full sha),
# plus "  [due for a decision]" when 2 Mondays lie between that date and --today.
# An adapt line ($2, the adapt mark) is a decision: not counted, never due.
# Counts the rest in UNDECIDED, the oldest date in OLDEST_PARTIAL. Call it
# outside $(...) so the count stays.
UNDECIDED=0 OLDEST_PARTIAL=""
partial_mark() {
  local since
  [ -n "$2" ] || UNDECIDED=$((UNDECIDED + 1))
  case "$NL$PARTIAL_SINCE$NL" in
    *"$NL$1 "*) ;;
    *)
      MARK="  partial since ?"
      echo "warning: no date for our partial port of $1 (its commit is not here)" >&2
      return 0 ;;
  esac
  since="$NL$PARTIAL_SINCE"; since="${since#*"$NL$1 "}"; since="${since%%"$NL"*}"
  MARK="  partial since $since"
  [ -z "$2" ] || return 0
  if [ -z "$OLDEST_PARTIAL" ] || [[ "$since" < "$OLDEST_PARTIAL" ]]; then OLDEST_PARTIAL="$since"; fi
  # day_number % 7 is 5 on a Monday, so (n + 2) / 7 counts the Mondays up to n.
  if [ $(((TODAY_N + 1) / 7 - ($(day_number "$since") + 2) / 7)) -ge 2 ]; then MARK="$MARK  [due for a decision]"; fi
}
partial_line() {
  if [ "$UNDECIDED" -eq 0 ]; then echo "Partial undecided: 0."; return 0; fi
  if [ -z "$OLDEST_PARTIAL" ]; then echo "Partial undecided: $UNDECIDED, oldest ? days."; return 0; fi
  echo "Partial undecided: $UNDECIDED, oldest $((TODAY_N - $(day_number "$OLDEST_PARTIAL"))) days."
}

# The status of task $1 (an identifier like GRE-5527) from the GSAM API
# (read-only GET), or nothing when there is no API or the lookup fails.
task_status() {
  local base="${GSAM_API_URL%/}" json
  base="${base%/api}"
  json="$(curl -sf -H "Authorization: Bearer $GSAM_API_KEY" "$base/api/issues/$1")" || return 0
  printf '%s' "$json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).status??""))}catch{}})'
}
# "orphan adapt: N rows on a closed task (<task>, ...)" for the carried rows in
# `tasks` whose task is done or cancelled: the Monday sync starts from open
# "Upstream adapt" tasks, so those rows have no owner. Nothing when every task is
# open. Needs GSAM_API_URL and GSAM_API_KEY; without them it warns on stderr.
orphan_line() {
  local t st n=0 closed=""
  [ "${#tasks[@]}" -gt 0 ] || return 0
  if [ -z "${GSAM_API_URL:-}" ] || [ -z "${GSAM_API_KEY:-}" ]; then
    echo "warning: no GSAM_API_URL/GSAM_API_KEY, orphan adapt check skipped" >&2
    return 0
  fi
  while read -r t; do
    st="$(task_status "$t")"
    case "$st" in
      done|cancelled)
        n=$((n + $(printf '%s\n' "${tasks[@]}" | grep -cxF -- "$t")))
        closed="$closed${closed:+, }$t" ;;
      '') echo "warning: orphan adapt check: no status for task $t" >&2 ;;
    esac
  done < <(printf '%s\n' "${tasks[@]}" | sort -u)
  [ "$n" -eq 0 ] || echo "orphan adapt: $n rows on a closed task ($closed)"
}

# True when commit $1 (full sha) is recorded taken or skipped: a row in
# doc/upstream-skipped.txt, a taken row in doc/upstream-taken.txt (by sha, or by
# the "(#<PR>)" at the end of its subject), or an "Upstream-Commit: <sha> taken"
# or "Upstream-PR: #<PR> taken" line on $MAIN. One `git rev-list --grep` per
# question, not the trailer scans below (GRE-10055).
adapt_decided() {
  local full="$1" alt="" i pr files=()
  [ ! -f "$SKIP_FILE" ] || files+=("$SKIP_FILE")
  [ ! -f "$TAKEN_FILE" ] || files+=("$TAKEN_FILE")
  if [ "${#files[@]}" -gt 0 ] && awk -v f="$(printf '%s' "$full" | tr 'A-F' 'a-f')" -v skip="$SKIP_FILE" '
    FILENAME == skip || $2 == "taken" {
      s = tolower($1)
      if (length(s) >= 7 && s !~ /[^0-9a-f]/ && index(f, s) == 1) { found = 1; exit }
    }
    END { exit !found }' "${files[@]}"; then
    return 0
  fi
  for ((i = 40; i >= 7; i--)); do alt="${alt:+$alt|}${full:0:i}"; done
  [ -z "$(git rev-list -1 -E -i --grep="^[[:space:]]*Upstream-Commit:[[:space:]]+($alt)[[:space:]]+taken[[:space:]]*$" "$BASE..$MAIN")" ] || return 0
  pr="$(git show -s --format=%s "$full" | sed -nE 's/.*\(#([0-9]+)\)[[:space:]]*$/\1/p')"
  [ -n "$pr" ] || return 1
  if [ -f "$TAKEN_FILE" ] && awk -v p="#$pr" '$1 == p && $2 == "taken" { found = 1; exit } END { exit !found }' "$TAKEN_FILE"; then
    return 0
  fi
  [ -n "$(git rev-list -1 -E --grep="^[[:space:]]*Upstream-PR:[[:space:]]+#?$pr[[:space:]]+taken[[:space:]]*$" "$BASE..$MAIN")" ]
}

# --adapt-only: the carried adapt commits not yet in main, taken or skipped.
# It reads doc/upstream-adapt.txt and asks git about those rows only: no walk
# of every message on $MAIN, so no trailer warnings and exit 0 (GRE-10055).
if [ "$ADAPT_ONLY" -eq 1 ]; then
  lines=() tasks=()
  while read -r full _; do
    [ -n "$full" ] || continue
    if git merge-base --is-ancestor "$full" "$MAIN" || adapt_decided "$full"; then continue; fi
    adapt_mark "$full"
    lines+=("$(git show -s --format='%h %cs %s' "$full")$MARK")
    tasks+=("${MARK##* }")
  done <<< "$ADAPT"
  carried_line
  orphan_line
  [ "${#lines[@]}" -eq 0 ] || printf '%s\n' "${lines[@]}"
  exit 0
fi

# Sets of full shas, one per line (bash 3.2 on macOS has no associative arrays).
TAKEN="$NL" PARTIAL="$NL" SKIPPED="$NL"
# The skipped and taken shas as recorded, one per line, for the adapt overlap.
DECIDED=""
add() { eval "$1=\"\${$1}$2\$NL\""; }
has() { case "$1" in *"$NL$2$NL"*) return 0 ;; esac; return 1; }
# "taken <PR>" and "partial <PR>" lines for ports from an open upstream PR,
# matched later against upstream subjects ending in "(#<PR>)".
PR_KINDS=""
# "<upstream full sha | #PR> <our commit>" for each partial port, for its date.
PARTIAL_PORTS=""

# "Upstream-Commit: <sha> taken|partial" and "Upstream-PR: #<PR> taken|partial"
# anywhere in a message, so the line still counts after a squash merge folds
# it into the body. Each output line ends in the full sha of our commit.
TRAILER_LINES="$(git log --format='%x1e%H%n%B' "$BASE..$MAIN" \
  | sed -nE 's/^'$'\x1e''([0-9a-f]+)$/OURS \1/p
      s/^[[:space:]]*Upstream-Commit:[[:space:]]+([0-9a-fA-F]{7,40})[[:space:]]+(taken|partial)[[:space:]]*$/SHA \1 \2/p
      s/^[[:space:]]*Upstream-PR:[[:space:]]+#?([0-9]+)[[:space:]]+(taken|partial)[[:space:]]*$/PR \1 \2/p' \
  | awk '$1 == "OURS" { ours = $2; next } { print $0, ours }')"
while read -r what id kind ours; do
  read -r full <&3 || full="-"
  [ -n "$what" ] || continue
  if [ "$what" = "PR" ]; then
    PR_KINDS="$PR_KINDS$kind $id$NL"
    [ "$kind" != "partial" ] || PARTIAL_PORTS="$PARTIAL_PORTS#$id $ours$NL"
    continue
  fi
  sha="$id"
  [ "$kind" != "taken" ] || DECIDED="$DECIDED$sha$NL"
  [ "$CHECK" -eq 0 ] || continue
  [ "$full" != "-" ] || full="$(resolve "$sha" "an Upstream-Commit line on $MAIN")"
  [ -n "$full" ] || continue
  if [ "$kind" = "taken" ]; then add TAKEN "$full"; else add PARTIAL "$full"; PARTIAL_PORTS="$PARTIAL_PORTS$full $ours$NL"; fi
done <<< "$TRAILER_LINES" 3< <([ "$CHECK" -eq 1 ] || printf '%s\n' "$TRAILER_LINES" | full_column 2)

# doc/upstream-taken.txt: "<sha> taken|partial <our commit> <note>", or
# "#<PR> taken|partial <our commit> <note>" for a port from an open upstream PR.
# TAKEN_OURS holds the <our commit> column, for the bare-line check.
TAKEN_OURS=""
if [ -f "$TAKEN_FILE" ]; then
  while read -r sha kind ours _; do
    read -r full <&3 || full="-"
    if [[ "$sha" =~ ^#[0-9]+$ ]]; then
      TAKEN_OURS="$TAKEN_OURS$ours$NL"
      case "$kind" in
        taken|partial) PR_KINDS="$PR_KINDS$kind ${sha#\#}$NL" ;;
        *) echo "warning: doc/upstream-taken.txt: $sha has kind '$kind', not taken|partial" >&2 ;;
      esac
      [ "$kind" != "partial" ] || PARTIAL_PORTS="$PARTIAL_PORTS$sha $ours$NL"
      continue
    fi
    case "$sha" in ''|'#'*) continue ;; esac
    TAKEN_OURS="$TAKEN_OURS$ours$NL"
    [ "$kind" != "taken" ] || DECIDED="$DECIDED$sha$NL"
    [ "$CHECK" -eq 0 ] || continue
    [ "$full" != "-" ] || full="$(resolve "$sha" "doc/upstream-taken.txt")"
    [ -n "$full" ] || continue
    case "$kind" in
      taken) add TAKEN "$full" ;;
      partial) add PARTIAL "$full"; PARTIAL_PORTS="$PARTIAL_PORTS$full $ours$NL" ;;
      *) echo "warning: doc/upstream-taken.txt: $sha has kind '$kind', not taken|partial" >&2 ;;
    esac
  done < "$TAKEN_FILE" 3< <([ "$CHECK" -eq 1 ] || full_column 1 < "$TAKEN_FILE")
fi

# A port from an open upstream PR names the PR, not a sha: upstream merges it
# later as a new (squash) commit. Each upstream commit whose subject ends in
# "(#<PR>)" for a taken or partial PR joins TAKEN or PARTIAL.
if [ -n "$PR_KINDS" ] && [ "$CHECK" -eq 0 ]; then
  while read -r kind full; do
    if [ "$kind" = "taken" ]; then add TAKEN "$full"; DECIDED="$DECIDED$full$NL"; else add PARTIAL "$full"; fi
  done < <(git log --no-merges --format='%H %s' "$BASE..$UPSTREAM" | awk '
    NR == FNR { if (NF == 2) kinds[$2] = kinds[$2] " " $1; next }
    match($0, /\(#[0-9]+\)[[:space:]]*$/) {
      pr = substr($0, RSTART + 2); sub(/\).*/, "", pr)
      if (!(pr in kinds)) next
      n = split(kinds[pr], k, " ")
      for (i = 1; i <= n; i++) print k[i], $1
    }' <(printf '%s' "$PR_KINDS") -)
fi

# doc/upstream-skipped.txt: "<sha> <reason>".
# SKIP_LINES holds "<full sha> <sha> <reason>" lines.
SKIP_LINES=""
if [ -f "$SKIP_FILE" ]; then
  while read -r sha reason; do
    read -r full <&3 || full="-"
    case "$sha" in ''|'#'*) continue ;; esac
    DECIDED="$DECIDED$sha$NL"
    [ "$CHECK" -eq 0 ] || continue
    [ "$full" != "-" ] || full="$(resolve "$sha" "doc/upstream-skipped.txt")"
    if [ -n "$full" ]; then add SKIPPED "$full"; SKIP_LINES="$SKIP_LINES$full $sha $reason$NL"; fi
  done < "$SKIP_FILE" 3< <([ "$CHECK" -eq 1 ] || full_column 1 < "$SKIP_FILE")
fi

# The shas a commit subject on $MAIN names as "upstream <sha>[, <sha>...]": a
# port that may lack the Upstream-Commit line.
PORTED="$(git log --format=%s "$BASE..$MAIN" \
  | grep -oiE 'upstream [0-9a-f]{7,40}(, [0-9a-f]{7,40})*' | grep -oiE '[0-9a-f]{7,40}' || true)"

# True when sha $1 and one of the shas in $2 (one per line) are prefixes of
# each other.
prefix_in() {
  local a d
  a="$(printf '%s' "$1" | tr 'A-F' 'a-f')"
  while read -r d; do
    [ -n "$d" ] || continue
    d="$(printf '%s' "$d" | tr 'A-F' 'a-f')"
    case "$a" in "$d"*) return 0 ;; esac
    case "$d" in "$a"*) return 0 ;; esac
  done <<< "$2"
  return 1
}

# Adapt lines whose commit is already skipped or taken, or that a subject on
# $MAIN names as ported, matched by sha prefix.
OVERLAP=()
if [ -f "$ADAPT_FILE" ]; then
  while read -r sha _; do
    case "$sha" in ''|'#'*) continue ;; esac
    if prefix_in "$sha" "$DECIDED"; then
      OVERLAP+=("in adapt and skipped/taken: $sha")
    elif prefix_in "$sha" "$PORTED"; then
      OVERLAP+=("ported but still listed: $sha")
    fi
  done < "$ADAPT_FILE"
fi
# Upstream-Commit and Upstream-PR lines on $MAIN with no taken|partial word:
# the script does not count them. A doc/upstream-taken.txt row whose
# <our commit> is the commit with the line covers it (history is not rewritten),
# and so does a taken or skip record of the line's sha.
while read -r ours line; do
  [ -n "$ours" ] || continue
  prefix_in "$ours" "$TAKEN_OURS" && continue
  read -r key named _ <<< "$line"
  [ "$key" != "Upstream-Commit:" ] || ! prefix_in "$named" "$DECIDED" || continue
  OVERLAP+=("no taken|partial word: $(git rev-parse --short "$ours") $line")
done < <(bare_trailers "$BASE..$MAIN")
# A commit on $MAIN with a line that is an upstream PR URL on its own (after an
# optional label such as "Upstream:") but no Upstream-Commit or Upstream-PR
# line: the script does not see the port at all. A URL inside prose does not
# count: upstream commits cherry-picked with their own message link other PRs
# that way, and the patch-id match already counts them. A doc/upstream-taken.txt
# row naming the commit covers it, as above.
while read -r ours pr; do
  [ -n "$ours" ] || continue
  prefix_in "$ours" "$TAKEN_OURS" && continue
  OVERLAP+=("port with no trailer: $(git rev-parse --short "$ours") #$pr")
done < <(git log --format='%x1e%H%n%B' "$BASE..$MAIN" | awk '
  function flush(   i) { if (c != "" && !trailer) for (i = 1; i <= n; i++) print c, prs[i]; n = 0; trailer = 0; split("", seen) }
  /^\036/ { flush(); c = substr($0, 2); next }
  /^[[:space:]]*Upstream-(Commit|PR):/ { trailer = 1; next }
  /^[[:space:]]*([A-Za-z-]+:?[[:space:]]+)?(https?:\/\/)?github\.com\/paperclipai\/paperclip\/pull\/[0-9]+\/?[[:space:]]*$/ {
    pr = $0; sub(/\/?[[:space:]]*$/, "", pr); sub(/.*\//, "", pr)
    if (!(pr in seen)) { seen[pr] = 1; prs[++n] = pr }
  }
  END { flush() }')
if [ "$CHECK" -eq 1 ]; then
  if [ "${#OVERLAP[@]}" -eq 0 ]; then echo "ok: no adapt line is skipped, taken or ported; no Upstream line lacks taken|partial; no port lacks a trailer."; exit 0; fi
  printf '%s\n' "${OVERLAP[@]}"
  exit 1
fi
[ "${#OVERLAP[@]}" -eq 0 ] || printf 'warning: %s\n' "${OVERLAP[@]}" >&2
# Exit 2 instead of 0 when a trailer warning was printed.
TRAILER_WARN=0
case "$NL$(printf '%s\n' ${OVERLAP[@]+"${OVERLAP[@]}"})" in
  *"${NL}no taken|partial word: "*|*"${NL}port with no trailer: "*) TRAILER_WARN=1 ;;
esac
finish() { exit $((TRAILER_WARN ? 2 : 0)); }

# For --clash and --revisit: "<full sha> <sha> <file>" for each file a skipped
# commit touched. Built here, not in clash(), which runs in $(...).
SKIP_TOUCH=""
if { [ "$CLASH" -eq 1 ] && [ "$COUNT_ONLY" -eq 0 ]; } || [ "$REVISIT" -eq 1 ]; then
  while read -r full sha _; do
    [ -n "$full" ] || continue
    while IFS= read -r f; do SKIP_TOUCH="$SKIP_TOUCH$full $sha $f$NL"; done \
      < <(git diff-tree --no-commit-id -r --name-only "$full")
  done <<< "$SKIP_LINES"
fi

# --sorted: "<sha> <YYYY-MM-DD> take|adapt|skip <reason>". SORTED holds
# "<full sha> <verdict> <date> <reason>" lines; the last one for a sha wins.
# "sorted-through <sha> <YYYY-MM-DD> <task> [note]" is the baseline: the daily
# checks before the file began sorted every upstream commit up to <sha>, so a
# commit at or before it counts as sorted. THROUGH holds "<full sha> <date>
# <task>" (the last line wins); a verdict line for a commit wins over it.
SORTED="" THROUGH=""
if [ -n "$SORTED_FILE" ]; then
  if [ ! -f "$SORTED_FILE" ]; then echo "error: --sorted $SORTED_FILE is not a file" >&2; exit 2; fi
  n=0
  while read -r sha since verdict reason; do
    n=$((n + 1))
    case "$sha" in ''|'#'*|'```'*) continue ;; esac
    if [ "$sha" = "sorted-through" ]; then
      read -r sha since verdict _ <<< "$since $verdict $reason"
      if ! [[ "$sha" =~ ^[0-9a-fA-F]{7,40}$ && "$since" =~ $DATE_RE && -n "$verdict" ]]; then
        echo "warning: $SORTED_FILE:$n is not 'sorted-through <sha> <YYYY-MM-DD> <task> [note]'" >&2
        continue
      fi
      full="$(resolve "$sha" "$SORTED_FILE:$n")"
      if [ -n "$full" ]; then THROUGH="$full $since $verdict"; fi
      continue
    fi
    if ! [[ "$sha" =~ ^[0-9a-fA-F]{7,40}$ && "$since" =~ $DATE_RE && "$verdict" =~ ^(take|adapt|skip)$ && -n "$reason" ]]; then
      echo "warning: $SORTED_FILE:$n is not '<sha> <YYYY-MM-DD> take|adapt|skip <reason>'" >&2
      continue
    fi
    full="$(resolve "$sha" "$SORTED_FILE:$n")"
    if [ -n "$full" ]; then SORTED="$SORTED$full $verdict $since $reason$NL"; fi
  done < "$SORTED_FILE"
fi
UNSORTED=0
# "  [sorted: through <short sha> <date> <task>]" for the baseline commits.
THROUGH_MARK=""
if [ -n "$THROUGH" ]; then
  read -r through_sha through_date through_task <<< "$THROUGH"
  THROUGH_MARK="  [sorted: through $(git rev-parse --short "$through_sha") $through_date $through_task]"
fi

# Identical patches already on main (plain cherry-picks).
while read -r mark sha; do
  if [ "$mark" = "-" ]; then add TAKEN "$sha"; fi
done < <(git cherry "$MAIN" "$UPSTREAM" "$BASE")

# The GHSA ids naming commit $1 (full sha) by sha prefix or by its PR $2
# (the "(#N)" at the end of its subject, without the #; may be empty).
advisory_for() {
  local entry id token pr="${2:+#$2}" ids=""
  [ "${#ADVISORY_MATCH[@]}" -gt 0 ] || return 0
  for entry in "${ADVISORY_MATCH[@]}"; do
    id="${entry%% *}" token="${entry#* }"
    case "$token" in
      "#"*) [ "$token" = "$pr" ] || continue ;;
      *) case "$1" in "$token"*) ;; *) continue ;; esac ;;
    esac
    case " $ids " in *" $id "*) ;; *) ids="${ids:+$ids }$id" ;; esac
  done
  [ -z "$ids" ] || printf '  [%s]' "$ids"
}

# "  [watch: <reason>]" when PR $1 (from a subject ending in "(#<PR>)") is in
# doc/upstream-watch.txt, else nothing.
watch_for() {
  local pr="$1" entry
  [ -n "$WATCH" ] && [ -n "$pr" ] || return 0
  case "$NL$WATCH" in *"$NL$pr "*) ;; *) return 0 ;; esac
  entry="$NL$WATCH"; entry="${entry#*"$NL$pr "}"; entry="${entry%%"$NL"*}"
  printf '  [watch: %s]' "${entry#* }"
}

# Security-looking: a security word in the subject, or a CVE/GHSA id anywhere.
# Upstream bodies are long, so security words in the body match too much.
# Matched in awk against the lower-cased text (awk reads them from ENVIRON, so
# the backslash stays). No {n} intervals: older awks do not have them.
export SECURITY_SUBJECT_RE='\(auth|secur|vulnerab|xss|csrf|ssrf|inject|traversal|redact|leak|credential|secret|sanitiz|bypass|privilege|authoriz|authenticat|permission|grant|token|ownership'
export SECURITY_ID_RE='cve-[0-9][0-9][0-9][0-9]-[0-9]+|ghsa-[0-9a-z][0-9a-z][0-9a-z][0-9a-z]-'

# The files in $2 (one per line) on one line, each followed by
# "(skipped <sha>, ...)" when a skipped commit older than $1 touched it.
name_skipped() {
  local f full sha path names words=""
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    names=""
    while read -r full sha path; do
      [ -n "$full" ] && [ "$path" = "$f" ] || continue
      git merge-base --is-ancestor "$full" "$1" || continue
      names="${names:+$names, }$sha"
    done <<< "$SKIP_TOUCH"
    words="${words:+$words }$f${names:+ (skipped $names)}"
  done <<< "$2"
  echo "$words"
}

# "clean" or "conflict: <files>" for cherry-picking $1 alone onto $MAIN.
clash() {
  local out rc=0
  out="$(git merge-tree --write-tree --name-only --no-messages --merge-base="$1^" "$MAIN" "$1")" || rc=$?
  case "$rc" in
    0) echo "clean" ;;
    1) echo "conflict: $(name_skipped "$1" "$(printf '%s\n' "$out" | sed 1d | sort -u)")" ;;
    *) echo "error: git merge-tree failed on $1 (needs git 2.40+)" >&2; exit 1 ;;
  esac
}

# --revisit: the skip lines that say "revisit", each with the pending commits
# that come after the skip (--ancestry-path) and touch its files. One awk pass
# over the pending log; input lines are "S <skip sha> <file>" (files the skip
# touched), "D <skip sha> <full sha>" (commits after it) and "X <full sha>"
# (taken or skipped), tab-separated. It prints "<skip sha>\t  <line>  [shares: <files>]".
if [ "$REVISIT" -eq 1 ]; then
  revisit="$(printf '%s' "$SKIP_LINES" | grep -i 'revisit' || true)"
  tab=$'\t'
  facts="$(
    printf '%s' "$SKIP_TOUCH" | while read -r full sha path; do
      case "$NL$revisit$NL" in *"$NL$full "*) printf 'S\t%s\t%s\n' "$sha" "$path" ;; esac
    done
    while read -r full sha _; do
      [ -n "$full" ] || continue
      git rev-list --ancestry-path "$full..$UPSTREAM" ^"$MAIN" | awk -v s="$sha" '{ print "D\t" s "\t" $0 }'
    done <<< "$revisit"
    printf '%s' "$TAKEN$SKIPPED" | awk 'NF { print "X\t" $0 }'
  )"
  shared="$(git log --reverse --no-merges --format='>%H %h %cs %s' --name-only "$BASE..$UPSTREAM" ^"$MAIN" \
    | awk -F"$tab" '
        NR == FNR {
          if ($1 == "S") touch[$3] = touch[$3] " " $2
          else if ($1 == "D") after[$2, $3] = 1
          else if ($1 == "X") drop[$2] = 1
          next
        }
        /^>/ { sp = index($0, " "); c = substr($0, 2, sp - 2); line[c] = substr($0, sp + 1); next }
        $0 == "" || !($0 in touch) || (c in drop) { next }
        {
          n = split(touch[$0], s, " ")
          for (i = 1; i <= n; i++) {
            if (!((s[i], c) in after)) continue
            k = s[i] SUBSEP c
            if (k in files) files[k] = files[k] " " $0
            else { order[++m] = k; files[k] = $0 }
          }
        }
        END {
          for (i = 1; i <= m; i++) {
            split(order[i], p, SUBSEP)
            print p[1] "\t  " line[p[2]] "  [shares: " files[order[i]] "]"
          }
        }' <(printf '#\n%s\n' "$facts") -)"
  echo "## Revisit ($(printf '%s' "$revisit" | grep -c . || true))"
  while read -r full sha reason; do
    [ -n "$full" ] || continue
    echo "$sha $reason"
    lines="$(printf '%s\n' "$shared" | awk -F"$tab" -v s="$sha" '$1 == s { print $2 }')"
    if [ -n "$lines" ]; then printf '%s\n' "$lines"; else echo "  no pending commit touches its files"; fi
  done <<< "$revisit"
  finish
fi

# "X <full sha>" (taken or skipped) and "P <full sha>" (partial) lines, for the
# awk filters below: a has() per commit is slow on thousands of commits.
DECIDED_FACTS="$(printf '%s' "$TAKEN$SKIPPED" | awk 'NF { print "X " $0 }'; printf '%s' "$PARTIAL" | awk 'NF { print "P " $0 }')"

# --count: the pending commits that are not taken, skipped or partial. No
# per-commit git call.
if [ "$COUNT_ONLY" -eq 1 ]; then
  git rev-list --no-merges "$BASE..$UPSTREAM" ^"$MAIN" | awk '
    NR == FNR { if ($1 == "X") drop[$2] = 1; else if ($1 == "P") part[$2] = 1; next }
    !($1 in drop) && !($1 in part) { n++ }
    END { print n + 0 }' <(printf '#\n%s\n' "$DECIDED_FACTS") -
  finish
fi

MIGRATIONS_DIR="packages/db/src/migrations"
# Our migration numbers on $MAIN, one per line.
OUR_MIGRATIONS="$(git ls-tree --name-only "$MAIN" "$MIGRATIONS_DIR/" \
  | sed -nE 's#^.*/([0-9]{4})_[^/]*\.sql$#\1#p' | sort -u)"

# One `git log` pass over the pending commits. For each commit that is not
# taken or skipped, awk prints one line, fields split by \x1f:
#   <full sha> <P if partial, else -> <%h %cs %s>[migration tag] <PR or empty> <1 if security-looking, else 0>
#   <"<verdict> <date> <reason>" from --sorted, or T if at or before the sorted-through sha, else empty>
# The migration tag is "  [migration: NNNN clash|free, ...]" for each
# NNNN_*.sql the commit adds in $MIGRATIONS_DIR (clash when $MAIN has its own
# NNNN). The PR is the "(#N)" at the end of the subject. Security-looking: the
# subject matches $SECURITY_SUBJECT_RE or the body $SECURITY_ID_RE.
# --name-status, not --name-only --diff-filter=A: that filter drops the commits
# that add no file. --no-renames: a moved file counts as added, as in diff-tree.
FS1=$'\x1f'
PENDING="$(git log --reverse --no-merges --no-renames --name-status \
  --format='%x1e%H%x1f%h %cs %s%x1f%s%x1f%B%x1f' "$BASE..$UPSTREAM" ^"$MAIN" \
  | MIGRATIONS_DIR="$MIGRATIONS_DIR" awk -v facts=<(printf '%s\n' "$DECIDED_FACTS"; printf '%s' "$OUR_MIGRATIONS" | awk 'NF { print "M " $0 }'
      [ -z "$THROUGH" ] || git rev-list "$through_sha" ^"$BASE" | awk '{ print "T " $0 }'
      printf '%s' "$SORTED" | awk 'NF { print "S " $0 }') '
    BEGIN {
      while ((getline l < facts) > 0) {
        split(l, w, " ")
        if (w[1] == "X") drop[w[2]] = 1
        else if (w[1] == "P") part[w[2]] = 1
        else if (w[1] == "M") ours[w[2]] = 1
        else if (w[1] == "T") through[w[2]] = 1
        else if (w[1] == "S") sorted[w[2]] = substr(l, length(w[2]) + 4)
      }
      dir = ENVIRON["MIGRATIONS_DIR"] "/"
      RS = "\036"; FS = "\037"
    }
    NR == 1 || ($1 in drop) { next }
    {
      n = split($5, f, "\n"); k = 0
      for (i = 1; i <= n; i++) {
        if (substr(f[i], 1, 2) != "A\t") continue
        path = substr(f[i], 3)
        if (substr(path, 1, length(dir)) != dir) continue
        rest = substr(path, length(dir) + 1)
        if (rest !~ /^[0-9][0-9][0-9][0-9]_[^\/]*\.sql$/) continue
        num = substr(rest, 1, 4)
        if (num in seen) continue
        seen[num] = 1; nums[++k] = num
      }
      for (i = 2; i <= k; i++) {
        v = nums[i]
        for (j = i - 1; j >= 1 && nums[j] > v; j--) nums[j + 1] = nums[j]
        nums[j + 1] = v
      }
      tag = ""
      for (i = 1; i <= k; i++) {
        tag = tag (i > 1 ? ", " : "") nums[i] ((nums[i] in ours) ? " clash" : " free")
        delete seen[nums[i]]
      }
      if (k) tag = "  [migration: " tag "]"
      pr = ""
      if (match($3, /\(#[0-9]+\)[[:space:]]*$/)) { pr = substr($3, RSTART + 2); sub(/\).*/, "", pr) }
      sec = (tolower($3) ~ ENVIRON["SECURITY_SUBJECT_RE"] || tolower($4) ~ ENVIRON["SECURITY_ID_RE"]) ? 1 : 0
      printf "%s\037%s\037%s%s\037%s\037%s\037%s\n", $1, (($1 in part) ? "P" : "-"), $2, tag, pr, sec, (($1 in sorted) ? sorted[$1] : (($1 in through) ? "T" : ""))
    }')"

# "<upstream full sha | #PR> <date>" for each partial port: the day our commit
# landed on $MAIN, which is the date of the first-parent commit that brought it
# in (a branch commit can be days older than its merge). The walk goes from the
# oldest first-parent commit to the newest and gives each commit not yet reached
# that date. A commit outside $BASE..$MAIN keeps its own date.
LANDED="$(while read -r id ours; do
    [ -n "$id" ] || continue
    if own="$(git log -1 --format='%H %cs' "$ours^{commit}" -- 2>/dev/null)"; then echo "$id $own"; fi
  done <<< "$PARTIAL_PORTS" | awk '
    NR == FNR { if (NF >= 2) { if (!tip) tip = $1; day[$1] = $2; $2 = ""; parents[$1] = $0 } next }
    FNR == 1 {
      for (c = tip; c in day; c = (split(parents[c], w, " ") > 1) ? w[2] : "") chain[++n] = c
      for (i = n; i >= 1; i--) {
        top = 1; stack[1] = chain[i]
        while (top > 0) {
          c = stack[top--]
          if (!(c in day) || (c in landed)) continue
          landed[c] = day[chain[i]]
          k = split(parents[c], w, " ")
          for (j = 2; j <= k; j++) stack[++top] = w[j]
        }
      }
    }
    { print $1, (($2 in landed) ? landed[$2] : $3) }' <(git log --format='%H %cs %P' "$BASE..$MAIN"; echo) -)"
# "<upstream full sha> <newest date>"; a "#<PR>" port counts for each upstream
# commit whose subject ends in "(#<PR>)".
PARTIAL_SINCE="$(while IFS="$FS1" read -r sha part _ pr _; do
    [ "$part" != "P" ] || echo "$sha #$pr"
  done <<< "$PENDING" | awk '
    NR == FNR { if (NF == 2 && $2 > since[$1]) since[$1] = $2; next }
    {
      d = since[$1]; if (since[$2] > d) d = since[$2]
      if (d != "") print $1, d
    }' <(printf '%s\n' "$LANDED") -)"

security=() other=() partial=()
while IFS="$FS1" read -r sha part line pr sec verdict; do
  [ -n "$sha" ] || continue
  adapt_mark "$sha"
  adapt="$MARK"
  line="$line$adapt"
  if [ "$part" = "P" ]; then partial_mark "$sha" "$adapt"; line="$line$MARK"; fi
  if [ "$CLASH" -eq 1 ]; then
    line="$line  [$(clash "$sha")]"
  fi
  ghsa="$(advisory_for "$sha" "$pr")$(watch_for "$pr")"
  if [ "$part" = "P" ]; then
    if [ -n "$ghsa" ] || [ "$sec" = "1" ]; then line="$line  [security]$ghsa"; fi
    partial+=("$line")
    continue
  fi
  if [ -n "$SORTED_FILE" ]; then
    case "$verdict" in
      '') UNSORTED=$((UNSORTED + 1)) ;;
      T) line="$line$THROUGH_MARK" ;;
      *) line="$line  [sorted: $verdict]" ;;
    esac
  fi
  if [ -n "$ghsa" ]; then
    security+=("$line$ghsa")
  elif [ "$sec" = "1" ]; then
    security+=("$line")
  else
    other+=("$line")
  fi
done <<< "$PENDING"

pending=$(( ${#security[@]} + ${#other[@]} ))

total="$(git rev-list --count --no-merges "$BASE..$UPSTREAM")"
echo "Upstream $(git rev-parse --short "$UPSTREAM") vs $MAIN $(git rev-parse --short "$MAIN"), since $BASE"
# The newest upstream commit in main: the last sync merge, or the fork point.
# A shallow clone (every GSAM worktree) cuts the history merge-base needs; a
# blank field read as "synced, nothing to check" (GRE-10430).
if synced="$(git merge-base "$MAIN" "$UPSTREAM" 2>/dev/null)"; then
  echo "Synced to: $(git rev-parse --short "$synced")"
elif [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
  echo "Synced to: unknown (shallow clone: run git fetch --unshallow)"
else
  echo "Synced to: unknown (no common ancestor)"
fi
echo "Upstream commits: $total. Pending: $pending. Partial: ${#partial[@]}."
[ -z "$SORTED_FILE" ] || echo "Unsorted: $UNSORTED."
[ -z "$THROUGH" ] || echo "Sorted through: $(git rev-parse --short "$through_sha") ($through_date, $through_task)."
carried_line
partial_line
# The cut history hides older ports: 35 partials showed where 57 were open
# (GRE-10621).
[ "$(git rev-parse --is-shallow-repository)" != "true" ] \
  || echo "Not complete: this shallow clone hides older ports, so partial entries are missing and pending is too high. Run git fetch --unshallow."
section() {
  local title="$1"; shift
  echo
  echo "## $title ($#)"
  [ "$#" -gt 0 ] && printf '%s\n' "$@"
  return 0
}
section "Security-looking" ${security[@]+"${security[@]}"}
section "Other" ${other[@]+"${other[@]}"}
section "Partial (rest not yet taken or skipped)" ${partial[@]+"${partial[@]}"}
if [ "$ADVISORIES" -eq 1 ]; then
  echo
  printf '%s\n' "${ADVISORY_REPORT[@]}"
fi
finish
