# Shared settings for scripts/greatstone-preview.sh and scripts/greatstone-release.sh.
# Source it; do not run it.
#
# Every path can be moved for a sandbox test (see doc/GREATSTONE-WAY-OF-WORKING.md):
#   GSAM_ROOT           the GSAM home (default ~/GSAM): live/, data/, backups/, preview/
#   GSAM_LIVE_DIR       live code checkout        (default $GSAM_ROOT/live)
#   GSAM_LIVE_DATA_DIR  live data                 (default $GSAM_ROOT/data)
#   GSAM_LIVE_URL       live server               (default http://localhost:3100)
#   GSAM_PREVIEW_PORT   preview server port       (default 3200)
#   GSAM_RELEASE_REPO   git repo that holds the rc-*/live-* tags (default: this checkout)
#   GSAM_LIVE_BOARD_KEY_FILE  board API key for the live server (default $GSAM_ROOT/release-board-key)
#   GSAM_TEST_GATE_DIR  release test gate: clone, logs, pass markers (default $GSAM_ROOT/test-gate)
#
# When live runs in login mode (authenticated), the restart request, the
# serverInfo read and the active-run count need a board login. The scripts send
# the board API key in GSAM_LIVE_BOARD_KEY_FILE (mode 0600, never in the repo).
# With no file they send no login, as in local_trusted (GRE-136).
#
# ~ is the home folder of the user account, not $HOME: agent runs set HOME to
# a temp folder, and the scripts must still find the real ~/GSAM.

GS_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GS_TOOLS_ROOT="$(cd "$GS_SCRIPT_DIR/.." && pwd)"
GS_USER_HOME="$(perl -e 'print((getpwuid($<))[7])' 2>/dev/null || true)"
GS_ROOT="${GSAM_ROOT:-${GS_USER_HOME:-$HOME}/GSAM}"
LIVE_DIR="${GSAM_LIVE_DIR:-$GS_ROOT/live}"
LIVE_DATA_DIR="${GSAM_LIVE_DATA_DIR:-$GS_ROOT/data}"
LIVE_URL="${GSAM_LIVE_URL:-http://localhost:3100}"
BACKUP_ROOT="$GS_ROOT/backups"
PREVIEW_ROOT="$GS_ROOT/preview"
PREVIEW_CODE_DIR="$PREVIEW_ROOT/code"
PREVIEW_DATA_DIR="$PREVIEW_ROOT/data"
PREVIEW_STATE_FILE="$PREVIEW_ROOT/preview.state"
PREVIEW_LOG="$PREVIEW_ROOT/preview.log"
PREVIEW_PORT="${GSAM_PREVIEW_PORT:-3200}"
PREVIEW_URL="http://localhost:$PREVIEW_PORT"
RELEASE_REPO="${GSAM_RELEASE_REPO:-$GS_TOOLS_ROOT}"
LIVE_BOARD_KEY_FILE="${GSAM_LIVE_BOARD_KEY_FILE:-$GS_ROOT/release-board-key}"
TEST_GATE_DIR="${GSAM_TEST_GATE_DIR:-$GS_ROOT/test-gate}"
INSTANCE_ID="default"

export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

say() { printf '%s\n' "$*"; }

# Fails with the reason when the board key file exists but others can read it
# or it is empty. No file is fine (local_trusted).
live_board_key_check() {
  [ -e "$LIVE_BOARD_KEY_FILE" ] || return 0
  local mode
  mode="$(perl -e 'printf "%o", (stat shift)[2] & 0777' "$LIVE_BOARD_KEY_FILE")"
  [ "$mode" = 600 ] || [ "$mode" = 400 ] || { say "$LIVE_BOARD_KEY_FILE has mode $mode; run: chmod 600 $LIVE_BOARD_KEY_FILE"; return 1; }
  [ -n "$(tr -d '[:space:]' <"$LIVE_BOARD_KEY_FILE")" ] || { say "$LIVE_BOARD_KEY_FILE is empty"; return 1; }
}

# Checks the live checkout for a leftover .git/index.lock before anything is
# backed up or tagged: with it, the checkout that moves live fails after the
# backup and the new live-* tag exist (GRE-180). A lock that is empty, older
# than GSAM_INDEX_LOCK_STALE_SECONDS (default 600), not open in any process
# and with no git process in the live checkout is left over from a crash; it
# is removed and said so. Any other lock fails with the reason and the path.
# When lsof is missing no process check is possible, so the lock stays.
live_index_lock_check() {
  local git_dir lock age max="${GSAM_INDEX_LOCK_STALE_SECONDS:-600}"
  git_dir="$(git -C "$LIVE_DIR" rev-parse --absolute-git-dir 2>/dev/null)" || return 0
  lock="$git_dir/index.lock"
  [ -e "$lock" ] || return 0
  command -v lsof >/dev/null 2>&1 \
    || { say "$lock exists and lsof is missing, so it cannot be checked; remove it by hand once no git command runs in $LIVE_DIR. Nothing was changed."; return 1; }
  [ ! -s "$lock" ] || { say "$lock exists and is not empty: a git command may be running in $LIVE_DIR. Nothing was changed."; return 1; }
  age="$(perl -e 'printf "%d", time - (stat shift)[9]' "$lock")"
  [ "$age" -ge "$max" ] || { say "$lock is ${age}s old (under ${max}s): a git command may be running in $LIVE_DIR. Nothing was changed."; return 1; }
  [ -z "$(lsof -t -- "$lock" 2>/dev/null)" ] || { say "$lock is open in process $(lsof -t -- "$lock" 2>/dev/null | tr '\n' ' '); a git command runs in $LIVE_DIR. Nothing was changed."; return 1; }
  if lsof -a -c git -d cwd -Fn 2>/dev/null | grep -qxF "n$(cd "$LIVE_DIR" && pwd -P)"; then
    say "$lock exists and a git process runs in $LIVE_DIR. Nothing was changed."
    return 1
  fi
  rm -f -- "$lock" || { say "$lock is stale but could not be removed. Nothing was changed."; return 1; }
  say "Removed a stale $lock (empty, ${age}s old, no git process)."
}

# curl with the live board key, when there is one. The key goes in through a
# file descriptor, never on a command line that ps can show.
live_curl() {
  if [ -s "$LIVE_BOARD_KEY_FILE" ]; then
    curl -H @<(printf 'Authorization: Bearer %s\n' "$(tr -d '[:space:]' <"$LIVE_BOARD_KEY_FILE")") "$@"
  else
    curl "$@"
  fi
}

# Runs scripts/greatstone-db.ts with this checkout's dependencies. A fresh
# clone (for example a scratch checkout of a tag) has none yet (GRE-732).
gs_tools_installed() {
  [ -f "$GS_TOOLS_ROOT/cli/node_modules/tsx/dist/cli.mjs" ] && return 0
  printf '%s: this checkout has no dependencies installed; run first: (cd %q && pnpm install --frozen-lockfile)\n' \
    "$(basename "$0" .sh)" "$GS_TOOLS_ROOT" >&2
  return 1
}

gs_db() {
  gs_tools_installed || return 1
  (cd "$GS_TOOLS_ROOT" && node cli/node_modules/tsx/dist/cli.mjs scripts/greatstone-db.ts "$@")
}

# Prints the connection string of the running live database, without the
# password (pass that as PGPASSWORD, see live_database_password, so it never
# shows in a process list). The port comes from the postmaster.pid file that
# PostgreSQL writes; nothing is written.
live_database_url() {
  local pidfile="$LIVE_DATA_DIR/instances/$INSTANCE_ID/db/postmaster.pid"
  [ -f "$pidfile" ] || return 1
  local pid port
  pid="$(sed -n 1p "$pidfile")"
  port="$(sed -n 4p "$pidfile")"
  kill -0 "$pid" 2>/dev/null || return 1
  printf 'postgres://paperclip@127.0.0.1:%s/paperclip\n' "$port"
}

# Prints the live database password. The server keeps a random one in
# secrets/embedded-postgres.password (GRE-930); a live server that has not
# started on that version yet still uses the old fixed password.
live_database_password() {
  local file="$LIVE_DATA_DIR/instances/$INSTANCE_ID/secrets/embedded-postgres.password"
  if [ -f "$file" ]; then
    head -n 1 "$file"
  else
    printf 'paperclip\n'
  fi
}

# Prints one field of <url>/api/health (a dotted path such as
# serverInfo.processStartedAt), or nothing. Never fails, so that it can be
# polled while the server restarts. In login mode, serverInfo needs the board key.
health_field() {
  { live_curl -fsS -m 5 "$1/api/health" 2>/dev/null || true; } \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{let v=JSON.parse(s);for(const k of process.argv[1].split("."))v=v?.[k];console.log(v??"")}catch{console.log("")}})' "$2"
}

# The "commit" of a running server. It is read from git in the server's
# folder, so it changes on checkout, before the server restarts.
health_commit() { health_field "$1" commit; }

# Counts queued or running agent runs across every company on <url>. While a
# task drain holds new runs (the one-click release sets one), queued runs cannot
# start, so only running ones count. A server that does not answer runs nothing.
# Fails with the reason when the server refuses the request (login mode and no
# or a bad board key).
active_runs() {
  node --input-type=module -e '
    import { readFileSync } from "node:fs";
    const [base, keyFile] = process.argv.slice(1);
    let key = "";
    try { key = readFileSync(keyFile, "utf8").trim(); } catch {}
    const headers = key ? { authorization: `Bearer ${key}` } : {};
    const get = async (p) => {
      const res = await fetch(base + p, { headers });
      if (!res.ok) {
        console.error(`GET ${p} answered ${res.status} ${(await res.text()).slice(0, 200)}`);
        process.exit(1);
      }
      return res.json();
    };
    try { await fetch(base + "/api/health"); } catch { console.log(0); process.exit(0); }
    let draining = false;
    try { draining = (await (await fetch(base + "/api/instance/task-drain", { headers })).json()).draining === true; } catch {}
    let active = 0;
    for (const company of await get("/api/companies")) {
      const runs = await get(`/api/companies/${company.id}/heartbeat-runs?limit=50`);
      const list = Array.isArray(runs) ? runs : (runs.runs ?? runs.items ?? []);
      active += list.filter((r) => r.status === "running" || (!draining && r.status === "queued")).length;
    }
    console.log(active);
  ' "$1" "$LIVE_BOARD_KEY_FILE"
}

# Prints the title (line 1 of the message) of rc tag <tag> in <repo>. Fails
# with the reason when the tag has no title: a lightweight tag, an empty first
# line, or a placeholder such as "Release candidate rc-...". Must match
# titleProblem in scripts/greatstone-candidate.mjs.
rc_tag_title() {
  local repo="$1" tag="$2" type title
  type="$(git -C "$repo" cat-file -t "refs/tags/$tag" 2>/dev/null)" || { say "unknown tag $tag"; return 1; }
  [ "$type" = tag ] || { say "$tag has no title: it is a lightweight tag. Cut it with scripts/greatstone-candidate.mjs"; return 1; }
  title="$(git -C "$repo" for-each-ref --format='%(contents:subject)' "refs/tags/$tag")"
  title="$(printf '%s' "$title" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
  if [ -z "$title" ] || [ "$title" = "$tag" ] || printf '%s' "$title" | grep -qiE '^(release candidate([^[:alnum:]]|$)|rc-[0-9])'; then
    say "$tag has no title (line 1 is \"$title\"). Cut it with scripts/greatstone-candidate.mjs --title \"...\""
    return 1
  fi
  say "$title"
}

# test_gate_check <commit> <tag>
# Fails with the reason when the full test suite has not passed on <commit>:
# scripts/greatstone-test-gate.sh writes $TEST_GATE_DIR/passed/<commit> only
# when every lane passed on exactly that commit.
test_gate_check() {
  local marker="$TEST_GATE_DIR/passed/$1"
  if [ -f "$marker" ]; then
    say "the full test suite passed on $2 ($1) at $(sed -n 's/^passed_at=//p' "$marker")"
    return 0
  fi
  say "the full test suite has not passed on $2 ($1): there is no pass marker $marker. Run it first: scripts/greatstone-test-gate.sh $2 (about 20 minutes on the PC). Only in an emergency: greatstone-release.sh --skip-test-gate \"<reason>\" $2 (logged in $TEST_GATE_DIR/overrides.log). Nothing was changed."
  return 1
}

# release_gate_check <commit> <tag>
# The release gate (GRE: release on GitHub's tests). Passes when Fork CI's full
# test matrix is green on GitHub for <commit>, or for the pull request run that
# tested the same files (scripts/greatstone-github-gate.mjs). While it runs, it
# waits up to GSAM_GITHUB_GATE_WAIT_SECONDS (default 3000; a main run takes
# about 36 minutes, see .github/workflows/fork-ci.yml). When GitHub cannot
# be asked, or with GSAM_RELEASE_GATE=pc (greatstone-release.sh --pc-gate), the
# PC test gate's pass marker decides instead (test_gate_check). Prints the
# verdict; a note about the fallback goes to stderr.
release_gate_check() {
  local out code
  if [ "${GSAM_RELEASE_GATE:-github}" = pc ]; then
    test_gate_check "$1" "$2"
    return
  fi
  out="$(node "$GS_SCRIPT_DIR/greatstone-github-gate.mjs" "$1" --wait "${GSAM_GITHUB_GATE_WAIT_SECONDS:-3000}" 2>&1)" && code=0 || code=$?
  case "$code" in
    0) say "$out"; return 0 ;;
    3)
      say "$out; using the PC test gate instead." >&2
      test_gate_check "$1" "$2"
      return ;;
    2) say "$out after $(( ${GSAM_GITHUB_GATE_WAIT_SECONDS:-3000} / 60 )) min of waiting. Release again when Fork CI has finished on GitHub. Nothing was changed." ;;
    *) say "$out. Fix it on main first. Only in an emergency: greatstone-release.sh --skip-test-gate \"<reason>\" $2 (logged in $TEST_GATE_DIR/overrides.log). Nothing was changed." ;;
  esac
  return 1
}

# site_contract_check <commit>
# The GSAM and website contract gate (GRE-2633). Passes when every site
# connected on live GSAM speaks at least the minSiteVersion in <commit>'s
# contracts/manifest.json (scripts/greatstone-site-contract-gate.mjs). A commit
# with no contract has nothing to check. Prints the verdict.
site_contract_check() {
  local manifest
  if ! manifest="$(git -C "$RELEASE_REPO" show "$1:contracts/manifest.json" 2>/dev/null)"; then
    say "this release has no GSAM and website contract; nothing to check."
    return 0
  fi
  printf '%s' "$manifest" | node "$GS_SCRIPT_DIR/greatstone-site-contract-gate.mjs" "$LIVE_URL" "$LIVE_BOARD_KEY_FILE"
}

# Makes the annotated <live-tag> on <commit> with the message of <rc-tag>: its
# title and changelog (GRE-120). The one place a live-* tag is made, for a
# release from the app and a release by hand alike.
tag_live_release() {
  local repo="$1" rc="$2" live="$3" commit="$4"
  git -C "$repo" for-each-ref --format='%(contents:subject)%0a%0a%(contents:body)' "refs/tags/$rc" \
    | git -C "$repo" tag -a "$live" "$commit" --cleanup=whitespace -F -
}

# drop_unpushed_live_tag <release-repo> <live-dir> <live-tag>
# After a failed release (GRE-239): deletes a live-* tag that origin does not
# have, in the release repo and in the live checkout. A pushed tag is kept.
# The release pushes only after live is healthy, so when origin cannot be
# asked the tag is taken as unpushed.
drop_unpushed_live_tag() {
  local repo="$1" live="$2" tag="$3" remote
  case "$tag" in live-*) ;; *) return 0 ;; esac
  remote="$(git -C "$repo" ls-remote --tags origin "refs/tags/$tag" 2>/dev/null)" || remote=""
  [ -z "$remote" ] || return 0
  # The reference-transaction guard refuses live-* deletes without this (GRE-9404).
  GSAM_ALLOW_TAG_DELETE=1 git -C "$repo" tag -d "$tag" >/dev/null 2>&1 && say "Deleted the unpushed tag $tag: that version did not run healthy." >&2
  GSAM_ALLOW_TAG_DELETE=1 git -C "$live" tag -d "$tag" >/dev/null 2>&1 || true
}

# Fails with the reason when the release scripts in <repo> are not those on
# origin/main (fetch first). A dev checkout that was not pulled runs an old
# release script; before GRE-120 that one wrote a generic live tag message
# with no title or changelog (GRE-178).
RELEASE_SCRIPT_FILES=(scripts/greatstone-release.sh scripts/greatstone-common.sh scripts/greatstone-live-release.sh scripts/greatstone-test-gate.sh scripts/greatstone-github-gate.mjs)
release_scripts_current() {
  local repo="$1" files
  files="$(git -C "$repo" diff --name-only origin/main -- "${RELEASE_SCRIPT_FILES[@]}" 2>&1)" \
    || { say "cannot compare the release scripts in $repo with origin/main ($files)"; return 1; }
  [ -z "$files" ] && return 0
  say "the release scripts in $repo are not the ones on origin/main ($(printf '%s' "$files" | tr '\n' ' ' | sed 's/ $//')); run: git -C $repo pull --ff-only origin main, then release again. Nothing was changed."
  return 1
}

# Records <dir> as the release repo in $GS_ROOT/release.conf, where the live
# server finds it to release from the app (GRE-121). Nothing removes this file,
# so it survives `greatstone-preview.sh stop` (GRE-71).
# A <dir> inside an agent run's scratch folder is not recorded: that folder is
# removed when the run ends, and release.conf would then name a missing repo
# (GRE-529). The release.conf already there is kept.
RELEASE_CONF_FILE="$GS_ROOT/release.conf"
record_release_repo() {
  local dir scratch
  dir="$(cd "$1" 2>/dev/null && pwd -P || printf '%s' "$1")"
  for scratch in "${GSAM_RUN_SCRATCH_DIR:-}" "${GSAM_TASK_SCRATCH_DIR:-}" "${GSAM_SCRATCH_DIR:-}" "${GSAM_TMPDIR:-}"; do
    [ -n "$scratch" ] || continue
    scratch="$(cd "$scratch" 2>/dev/null && pwd -P || printf '%s' "${scratch%/}")"
    case "$dir/" in
      "$scratch/"*)
        say "Not recording $1 as the release repo: it is in the run scratch folder $scratch, which is removed when the run ends. $RELEASE_CONF_FILE is unchanged." >&2
        return 0 ;;
    esac
  done
  mkdir -p "$GS_ROOT"
  printf 'release_repo=%s\n' "$1" >"$RELEASE_CONF_FILE.tmp" && mv "$RELEASE_CONF_FILE.tmp" "$RELEASE_CONF_FILE"
}

# Writes the release phase (switching, restarting) for the one-click release,
# when the launcher asked for it. The server shows it as progress.
release_phase() {
  [ -n "${GSAM_RELEASE_PHASE_FILE:-}" ] || return 0
  printf '%s\n' "$1" >"$GSAM_RELEASE_PHASE_FILE"
}

# Reads one key from the preview state file.
preview_state() {
  [ -f "$PREVIEW_STATE_FILE" ] || return 0
  sed -n "s/^$1=//p" "$PREVIEW_STATE_FILE"
}

# True when the process group recorded in the state file is the preview.
preview_running() {
  local pid
  pid="$(preview_state pid)"
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  ps -o command= -p "$pid" | grep -qF -- "$PREVIEW_DATA_DIR"
}

# gs_lock <name> [<what>...]: one holder at a time for the steps that share ~/GSAM/preview
# ("preview") or cut tags ("candidate"). On 15 Oct 2026 Flint's preview starts
# ran while John's did: each start removed the seed folder and the data copy
# the other was restoring, and stopped its database. The lock is the folder
# $GS_ROOT/locks/<name>.lock with the holder's pid ($$, also from a $(...)),
# run and issue; the caller removes it on exit.
# A lock whose holder is gone (killed with SIGKILL, so no exit trap) is taken
# over. Fails, naming the holder, when another step holds it.
# An agent run takes over its own lock once (takeovers=1 in the owner file).
# On 25 Oct 2026 Flint's run started the preview again and again for 50 min:
# each start was killed (no exit trap) and the next took over its own lock
# and began from scratch, while a release waited (GRE-2486). The second
# takeover by the same run fails and says why.
gs_lock() {
  local dir="$GS_ROOT/locks/$1.lock" pid age run_id takeovers=0 owner_run owner_takeovers
  run_id="$(printf '%s' "${GSAM_RUN_ID:-}" | tr -d '\r\n')"
  mkdir -p "$GS_ROOT/locks"
  if ! mkdir "$dir" 2>/dev/null; then
    pid="$(sed -n 's/^pid=//p' "$dir/owner" 2>/dev/null || true)"
    age="$(perl -e 'printf "%d", time - (stat shift)[9]' "$dir" 2>/dev/null || echo 0)"
    # No owner yet: the holder made the folder a moment ago and writes it next.
    if { [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; } || { [ -z "$pid" ] && [ "$age" -lt 60 ]; }; then
      say "another $1 step runs ($(tr '\n' ' ' <"$dir/owner" 2>/dev/null | sed 's/ $//')); wait for it to end. If none runs, remove $dir."
      return 1
    fi
    owner_run="$(sed -n 's/^run_id=//p' "$dir/owner" 2>/dev/null || true)"
    owner_takeovers="$(sed -n 's/^takeovers=//p' "$dir/owner" 2>/dev/null || true)"
    if [ -n "$run_id" ] && [ "$owner_run" = "$run_id" ]; then
      if [ "${owner_takeovers:-0}" -ge 1 ] 2>/dev/null; then
        say "this run ($run_id) already took over its own $1 lock once, and that step (pid ${pid:-<none>}) was also stopped before it ended, most likely by a tool time limit. Not starting a third time. A preview start runs in the background for 8 to 12 minutes: see why it ended with 'greatstone-preview.sh status' (it reads ~/GSAM/preview/start.log), or say on the task why it cannot finish. Check the release queue first: node scripts/greatstone-release-queue.mjs status"
        return 1
      fi
      takeovers=$(( ${owner_takeovers:-0} + 1 ))
    fi
    rm -rf "$dir"
    mkdir "$dir" 2>/dev/null || { say "another $1 step took the lock just now; try again."; return 1; }
    say "Took over the $1 lock from pid ${pid:-<none>}, which no longer runs." >&2
  fi
  printf 'pid=%s\ncommand=%s\nrun_id=%s\nissue_id=%s\nstarted_at=%s\ntakeovers=%s\n' "$$" "$(basename "$0") ${*:2}" \
    "$run_id" "$(printf '%s' "${GSAM_TASK_ID:-}" | tr -d '\r\n')" \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$takeovers" >"$dir/owner"
}

# preview_check <commit> <tag>
# Fails with the reason unless the preview runs <commit> and answers on
# /api/health now. On 15 Oct 2026 the preview of rc-2026-10-15.3 never came up
# and the release went out anyway, because the release only refused a preview
# of a different tag, not a missing or broken one.
preview_check() {
  local skip="Only in an emergency: greatstone-release.sh --skip-preview \"<reason>\" $2 (logged in $GS_ROOT/preview-overrides.log). Nothing was changed."
  preview_running || { say "no preview of $2 is running, so it was not checked on a copy of the live data. Start it: scripts/greatstone-preview.sh start $2. $skip"; return 1; }
  [ "$(preview_state commit)" = "$1" ] \
    || { say "the preview runs $(preview_state tag) ($(preview_state commit)), not $2. Release the tag you checked, or check $2 in the preview first. $skip"; return 1; }
  [ "$(health_commit "$PREVIEW_URL")" = "$1" ] \
    || { say "the preview of $2 does not answer on $PREVIEW_URL/api/health; see $PREVIEW_LOG. $skip"; return 1; }
  say "the preview runs $2 ($1) and answers on $PREVIEW_URL"
}

# verify_live_commit <short>
# Flint's live check (row 908): passes when the full commit live reports on
# /api/health starts with <short>, the short commit in the release note. Fails
# with both values otherwise, and for a short commit under 7 characters, which
# could match more than one commit. Read-only.
verify_live_commit() {
  local short="${1:-}" full
  [ "${#short}" -ge 7 ] || { say "verify_live_commit: the short commit '$short' has under 7 characters; give the one in the release note."; return 1; }
  full="$(health_commit "$LIVE_URL")"
  case "$full" in
    "$short"*) say "live commit $full starts with $short: pass" ;;
    *) say "live commit ${full:-<no answer on $LIVE_URL/api/health>} does not start with $short: fail"; return 1 ;;
  esac
}

# The files whose change alters the live database when a release starts: the
# migrations (SQL and meta journal and snapshots), the schema and the rest of
# packages/db (how migrations apply, the embedded PostgreSQL and its version),
# plugin migrations, and the server's startup backfills that write data on
# every start (index.ts calls them). Tests are not counted.
DB_CHANGE_PATHSPECS=(
  packages/db/
  ':(glob)packages/plugins/**/migrations/**'
  server/src/services/principal-access-compatibility.ts
  server/src/services/tool-oauth-legacy-backfill.ts
  server/src/services/built-in-agents.ts
  ':(exclude,glob)**/*.test.ts'
  ':(exclude,glob)**/__fixtures__/**'
)

# db_change_check <live-commit> <candidate-commit>
# Does a release from <live-commit> to <candidate-commit> change the database?
# Succeeds, saying so, only when git shows no change to DB_CHANGE_PATHSPECS
# between the two. Fails with the reason on a change, and when it cannot tell
# (no live commit, a commit the release repo lacks, a git error): then the
# release needs the preview, which proves the migrations on a copy of live data.
db_change_check() {
  local live="$1" cand="$2" files
  [ -n "$live" ] && [ -n "$cand" ] \
    || { say "cannot tell whether the database changes: the live commit (${live:-unknown}) or the candidate (${cand:-unknown}) is unknown"; return 1; }
  files="$(git -C "$RELEASE_REPO" diff --no-renames --name-only "$live" "$cand" -- "${DB_CHANGE_PATHSPECS[@]}" 2>&1)" \
    || { say "cannot tell whether the database changes between ${live:0:9} and ${cand:0:9}: $(printf '%s' "$files" | head -n 1)"; return 1; }
  if [ -n "$files" ]; then
    say "the database changes between ${live:0:9} and ${cand:0:9}: $(printf '%s' "$files" | head -n 5 | paste -sd ',' - | sed 's/,/, /g')$([ "$(printf '%s\n' "$files" | wc -l)" -le 5 ] || printf ' and more')"
    return 1
  fi
  say "no database changes between ${live:0:9} and ${cand:0:9}"
}

# Prints the PIDs whose command line matches <pattern> (extended regex) and
# whose working folder is <dir> or inside it. The folder tells live (~/GSAM/live)
# from the preview (~/GSAM/preview/code) and from sandboxes in worktrees.
pids_in_dir() {
  local dir="$1" pattern="$2" pid cwd
  for pid in $(pgrep -f -- "$pattern" 2>/dev/null || true); do
    cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')"
    case "$cwd" in "$dir" | "$dir"/*) printf '%s\n' "$pid" ;; esac
  done
}

# Waits up to <seconds> for every PID in the list to exit. Fails if one is left.
wait_gone() {
  local secs="$1"
  shift
  [ "$#" -gt 0 ] || return 0
  for _ in $(seq 1 "$secs"); do
    kill -0 "$@" 2>/dev/null || return 0
    sleep 1
  done
  ! kill -0 "$@" 2>/dev/null
}

# Stops the whole live server (GRE-442): its dev runner, every server tree in
# the live checkout the runner leaves behind, and the live database. Before
# #274 a stopped runner on Linux orphaned tsx, the server and PostgreSQL (the
# 2 Oct bug), so each step looks for what the step before it left. Fails, and
# names what is still running on stderr; then nothing new may start.
stop_live_server() {
  local dir pids pgfile pgpid left
  dir="$(cd -P "$LIVE_DIR" && pwd)"
  pids="$(pids_in_dir "$dir" 'dev-runner\.ts')"
  if [ -n "$pids" ]; then
    say "Stopping the live dev runner (pid $(echo $pids))..."
    # shellcheck disable=SC2086
    kill -TERM $pids 2>/dev/null || true
    # The runner from #274 on stops its server group in up to ~15s.
    # shellcheck disable=SC2086
    wait_gone 30 $pids || { printf '%s\n' "the live dev runner (pid $(echo $pids)) did not stop within 30s" >&2; return 1; }
  fi
  # tsx passes SIGTERM on to the server, which writes its hot-restart snapshot
  # and stops PostgreSQL. Only tsx gets it: a second SIGTERM to the server
  # itself could cut that short.
  pids="$(pids_in_dir "$dir" 'tsx/dist/cli\.mjs .*src/index\.ts')"
  if [ -n "$pids" ]; then
    say "Stopping the live server left by the runner (tsx pid $(echo $pids))..."
    # shellcheck disable=SC2086
    kill -TERM $pids 2>/dev/null || true
    # shellcheck disable=SC2086
    wait_gone 30 $pids || true
  fi
  # A server with no tsx above it.
  pids="$(pids_in_dir "$dir" 'src/index\.ts')"
  if [ -n "$pids" ]; then
    say "Stopping the live server process (pid $(echo $pids))..."
    # shellcheck disable=SC2086
    kill -TERM $pids 2>/dev/null || true
    # shellcheck disable=SC2086
    wait_gone 30 $pids || true
  fi
  # The live database, if it outlived the server. SIGINT is a fast shutdown.
  pgfile="$LIVE_DATA_DIR/instances/$INSTANCE_ID/db/postmaster.pid"
  pgpid="$(sed -n 1p "$pgfile" 2>/dev/null || true)"
  if [ -n "$pgpid" ] && kill -0 "$pgpid" 2>/dev/null; then
    say "Stopping the live database (pid $pgpid)..."
    kill -INT "$pgpid" 2>/dev/null || true
    wait_gone 30 "$pgpid" || true
  fi
  left="$(pids_in_dir "$dir" 'dev-runner\.ts|src/index\.ts')"
  if [ -n "$pgpid" ] && kill -0 "$pgpid" 2>/dev/null; then left="$left $pgpid"; fi
  if [ -n "$(echo $left)" ]; then
    printf '%s\n' "these live processes did not stop: $(echo $left) (see: ps -o pid,pgid,args -p $(echo $left | tr ' ' ','))" >&2
    return 1
  fi
  if curl -fsS -m 2 -o /dev/null "$LIVE_URL/api/health" 2>/dev/null; then
    printf '%s\n' "a server still answers on $LIVE_URL after live was stopped" >&2
    return 1
  fi
}

# Starts live with $GS_ROOT/start-live.sh in a session of its own, so that the
# end of the session this script runs in (a closed terminal, an SSH logout, the
# end of a wsl.exe call) cannot hang up the live server. On 3 Oct 2026 the end
# of the wsl.exe call that ran a --full-restart release stopped live moments
# after it reported healthy. --wait keeps the exit status of start-live.sh.
# macOS has no setsid; there start-live.sh runs directly, as before.
start_live_server() {
  if command -v setsid >/dev/null 2>&1; then
    setsid --wait "$GS_ROOT/start-live.sh" </dev/null
  else
    "$GS_ROOT/start-live.sh" </dev/null
  fi
}
