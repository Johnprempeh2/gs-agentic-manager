#!/usr/bin/env bash
# Try a version before it goes live (see doc/GREATSTONE-WAY-OF-WORKING.md).
#
#   scripts/greatstone-preview.sh start <tag>   run <tag> at http://localhost:3200 on a copy of the live data;
#                                               returns at once and goes on in the background (8 to 12
#                                               minutes), logging to ~/GSAM/preview/start.log
#   scripts/greatstone-preview.sh status        say whether the last start is starting, up or failed, what
#                                               the preview runs, which migrations it applied on start,
#                                               and whether any agent run started
#   scripts/greatstone-preview.sh wait [--timeout-seconds N]
#                                               check the start every 15 seconds until it is up (exit 0),
#                                               failed (exit 1) or N seconds (default 900) passed (exit 1);
#                                               reads only, so stopping it changes nothing
#   scripts/greatstone-preview.sh switch-tests  run the tests of every Experimental switch that is on
#                                               (the preview has live's values); fails when one fails
#   scripts/greatstone-preview.sh shot <path> <name>
#                                               screenshot http://localhost:3200<path> at laptop and
#                                               phone size into ~/GSAM/preview/shots/<tag>-<name>-*.png
#                                               and its console errors and failed requests into <tag>-<name>-console.txt
#   scripts/greatstone-preview.sh script <file.mjs> [args]
#                                               run your own Playwright script with the preview's
#                                               dependencies (never copy it into ~/GSAM/live)
#   scripts/greatstone-preview.sh evidence [<tag>]
#                                               print a Markdown table of the shots of <tag> (default: the
#                                               running preview's) with console error and failed request counts
#   scripts/greatstone-preview.sh stop          stop the preview (only the preview)
#
# start, switch-tests and stop run one at a time (the "preview" lock in
# ~/GSAM/locks); a second one fails and names the run that holds it. While the
# release queue releases, an agent run's start, switch-tests and stop are refused.
# A background start holds the lock until it ends. The queue's own start
# (GSAM_RELEASE_QUEUE_ITEM) runs in the foreground, as the queue waits for it.
#
# The preview lives in ~/GSAM/preview: code/ is its own clone at <tag>, data/
# is a fresh copy of the live data. It only reads ~/GSAM/data and never talks
# to the server on port 3100. Agents are off: the scheduler, timer heartbeats
# and every agent wake are switched off, and the live secrets key is not
# copied, so stored credentials cannot be used.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/greatstone-common.sh"

die() { printf 'preview: %s\n' "$*" >&2; exit 1; }

# The preview server gets only these variables; nothing from the caller's
# shell (GSAM_HOME, GSAM_CONFIG, DATABASE_URL, agent tokens) can leak in.
# HOME is the account home, not the agent's temp HOME, and GSAM_ROOT is the
# root this script uses, so the Releases page finds release.conf (GRE-171).
PREVIEW_ENV=(
  HOME="${GS_USER_HOME:-$HOME}" GSAM_ROOT="$GS_ROOT" USER="${USER:-}" LOGNAME="${LOGNAME:-}" SHELL=/bin/bash LANG="${LANG:-en_US.UTF-8}"
  TMPDIR="${TMPDIR:-/tmp}" PATH="$PATH" COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  PORT="$PREVIEW_PORT"
  HEARTBEAT_SCHEDULER_ENABLED=false
  GSAM_RESTORE_IN_PROGRESS=true
  GSAM_DB_BACKUP_ENABLED=false
  GSAM_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1
  GSAM_FEEDBACK_EXPORT_BACKEND_URL=http://127.0.0.1:9
  GSAM_MANAGED_RUNTIME_HTTPS=off
  GSAM_SECRETS_MASTER_KEY_FILE="$PREVIEW_DATA_DIR/instances/$INSTANCE_ID/secrets/master.key"
)

port_in_use() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

# A background start (GRE-3502): its pid, id, tag and log, and where it logs.
# start.step names the step that runs now (its process group and what it is).
START_STATE_FILE="$PREVIEW_ROOT/start.state"
START_LOG="$PREVIEW_ROOT/start.log"
START_STEP_FILE="$PREVIEW_ROOT/start.step"
start_state() {
  [ -f "$START_STATE_FILE" ] || return 0
  sed -n "s/^$1=//p" "$START_STATE_FILE"
}

# Prints the pid of the background start recorded in start.state while it
# runs; fails when it does not. The worker is the leader of its own session
# and group, and its command line ends in "_start-detached <tag> <start id>".
# The recorded pid comes first; when it is gone or names another process, the
# worker is looked up by its start id, so a stale pid never makes a running
# start look failed (GRE-3505).
start_worker_pid() {
  local pid id
  pid="$(start_state pid)" id="$(start_state start_id)"
  [ -n "$id" ] || return 1
  id="_start-detached $(start_state tag) $id"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && ps -o args= -p "$pid" | grep -qF -- "$id"; then
    printf '%s\n' "$pid"
    return 0
  fi
  ps -eo pid=,pgid=,args= | START_ID="$id" awk '$1 == $2 && index($0, ENVIRON["START_ID"]) { print $1; found = 1; exit } END { exit !found }'
}

start_running() { start_worker_pid >/dev/null; }

# Stops the step a start left running (its process group), if any.
stop_start_step() {
  local pgid
  pgid="$(sed -n '1s/ .*//p' "$START_STEP_FILE" 2>/dev/null || true)"
  if [ -n "$pgid" ] && kill -0 -- "-$pgid" 2>/dev/null; then
    kill -TERM -- "-$pgid" 2>/dev/null || true
    for _ in $(seq 1 10); do kill -0 -- "-$pgid" 2>/dev/null || break; sleep 0.5; done
    kill -KILL -- "-$pgid" 2>/dev/null || true
  fi
  rm -f "$START_STEP_FILE"
}

# With the preview lock held no start runs, so a step in start.step was left
# by a start that was stopped by force: say so and stop it (GRE-3505).
end_left_step() {
  local step
  step="$(sed -n '1p' "$START_STEP_FILE" 2>/dev/null || true)"
  if [ -n "$step" ] && kill -0 -- "-${step%% *}" 2>/dev/null; then
    say "Stopping '${step#* }', which a stopped start left running (process group ${step%% *})..."
  fi
  stop_start_step
}

# The time limit of one start: every step of it must end within this many
# seconds of its start, or the start fails and stops that step. Stopgap: 45
# minutes (was 30) while the faster database copy of 15 Nov 2026 proves itself;
# put it back to 1800 once a few starts have finished well inside 30.
START_LIMIT_S="${GSAM_PREVIEW_START_LIMIT_S:-2700}"
start_limit_text() { if [ "$START_LIMIT_S" -ge 120 ]; then echo "$((START_LIMIT_S / 60)) minutes"; else echo "$START_LIMIT_S seconds"; fi; }

# Runs one long step of a start, <what> in <dir>, in a process group of its
# own, and stops it when the start's time limit passes. On 1 Nov 2026 a
# `pnpm install` in a background start waited for ever, its pnpm store and
# TMPDIR removed with the agent run that started it, and the start said
# "starting" for 12 minutes and more (GRE-3505, GRE-3525).
run_step() {
  run_step_code "$@" || die "$1 failed (exit $?)."
}

# As run_step, but returns the step's exit code when it fails, for a step the
# caller may try again. It still fails the start at the time limit.
run_step_code() {
  local what="$1" dir="$2" pid code=0
  shift 2
  [ "$(date +%s)" -lt "$START_DEADLINE" ] || die "no time was left for $what within the start's limit of $(start_limit_text)."
  set -m
  (cd "$dir" && exec "$@") </dev/null &
  pid=$!
  set +m
  printf '%s %s\n' "$pid" "$what" >"$START_STEP_FILE"
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$(date +%s)" -ge "$START_DEADLINE" ]; then
      stop_start_step
      wait "$pid" 2>/dev/null || true
      die "$what did not end within the start's limit of $(start_limit_text) and was stopped."
    fi
    sleep 1
  done
  wait "$pid" || code=$?
  rm -f "$START_STEP_FILE"
  return "$code"
}

# Writes the state file for a started preview: <tag> <commit> <pid> <source repo>,
# and the agent run and issue that started it (empty outside an agent run). A
# background start has no GSAM_RUN_ID and gets them as GS_PREVIEW_RUN_ID and
# GS_PREVIEW_ISSUE_ID.
write_preview_state() {
  cat >"$PREVIEW_STATE_FILE" <<EOF
tag=$1
commit=$2
pid=$3
port=$PREVIEW_PORT
source_repo=$4
started_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
run_id=$(printf '%s' "${GS_PREVIEW_RUN_ID:-${GSAM_RUN_ID:-}}" | tr -d '\r\n')
issue_id=$(printf '%s' "${GS_PREVIEW_ISSUE_ID:-${GSAM_TASK_ID:-}}" | tr -d '\r\n')
EOF
}

# Says when and by whom the running preview was started, e.g. "started 3h ago
# by run <id> for issue <id>", so a preview left by a run that ended early can
# be traced (GRE-525). State files written before that have no run or issue.
preview_origin() {
  started_by preview_state
}

# "started 3h ago by run <id> for issue <id>" from the started_at, run_id and
# issue_id that <reader> (preview_state or start_state) gives.
started_by() {
  local age
  age="$(perl -MTime::Local -e '
    my ($y, $mo, $d, $h, $mi, $s) = ($ARGV[0] // "") =~ /^(\d+)-(\d+)-(\d+)T(\d+):(\d+):(\d+)Z$/ or exit;
    my $t = time - timegm($s, $mi, $h, $d, $mo - 1, $y);
    $t = 0 if $t < 0;
    print $t < 60 ? "${t}s ago" : $t < 3600 ? int($t / 60) . "m ago" : $t < 86400 ? int($t / 3600) . "h ago" : int($t / 86400) . "d ago";
  ' "$("$1" started_at)" 2>/dev/null || true)"
  printf 'started %s by run %s for issue %s' "${age:-at an unknown time}" \
    "$("$1" run_id | grep . || echo unknown)" "$("$1" issue_id | grep . || echo unknown)"
}

# Says which migrations the preview server applied to its data copy when it
# started, from its "Applying N pending migrations" log line(s), so the
# release task's "Migrations:" line can be checked (GRE-827). The server logs
# "Applying N pending migrations for <db> {"pendingMigrations":[...]}"; the
# dev runner's `pnpm db:migrate`, which applies them first in the preview,
# logs "Applying N pending migration(s): a.sql, b.sql" (GRE-902; older tags
# end with "..." and no names). Reads only the preview log; a missing or
# unreadable log gives "unknown (no log)".
preview_migrations() {
  local names
  if [ ! -r "$PREVIEW_LOG" ] || ! names="$(perl -ne '
    s/\e\[[0-9;]*m//g;
    next unless /Applying (\d+) pending migration(?:s|\(s\))/;
    my $n = $1;
    my @found = /"pendingMigrations":\[([^\]]*)\]/ ? ($1 =~ /"([^"]+)"/g)
      : /pending migration\(s\): (.+?)\s*$/ ? split(/,\s*/, $1) : ();
    @found = ("$n migrations (names not in the log)") unless @found;
    for (@found) { print "$_\n" unless $seen{$_}++ }
  ' "$PREVIEW_LOG" 2>/dev/null)"; then
    printf 'migrations applied on start: unknown (no log)'
    return 0
  fi
  printf 'migrations applied on start: %s' "$(printf '%s' "${names:-none}" | paste -sd ',' - | sed 's/,/, /g')"
}

# Installs the preview clone's dependencies. An agent run has a temp HOME and
# XDG folders, so pnpm used an empty store and corepack cache each time:
# --prefer-offline had nothing to use, every start downloaded the whole tree,
# and a slow registry stalled it for 30+ minutes (GRE-3515). The install now
# uses the account home, so it shares live's pnpm store and corepack cache.
# Each attempt has a time limit; a stalled attempt is stopped and tried once
# more (pnpm install is safe to repeat), then start fails and says so.
# Non-interactive: if the store changes, pnpm asks (hidden by
# --reporter=silent) to purge node_modules and would wait forever.
preview_install() {
  local limit="${GSAM_PREVIEW_INSTALL_TIMEOUT:-600}" attempt
  for attempt in 1 2; do
    if preview_install_once "$limit"; then
      preview_check_patches "$limit"
      return 0
    fi
    say "preview: pnpm install failed or took over ${limit}s (attempt $attempt of 2)"
  done
  die "pnpm install in $PREVIEW_CODE_DIR did not finish in 2 attempts of ${limit}s; check the network and the account's pnpm store. Nothing was copied (GRE-3515)."
}

# One `pnpm install` in the preview clone, stopped after <limit> seconds.
# It runs as a step of the start (run_step_code), so the start's time limit
# and 'stop' end it too.
preview_install_once() {
  local -a timer=()
  command -v timeout >/dev/null 2>&1 && timer=(timeout --kill-after=30 "$1")
  run_step_code "pnpm install" "$PREVIEW_CODE_DIR" env -u XDG_DATA_HOME -u XDG_CACHE_HOME -u XDG_CONFIG_HOME -u XDG_STATE_HOME \
    -u COREPACK_HOME HOME="${GS_USER_HOME:-$HOME}" ${timer[@]+"${timer[@]}"} pnpm install --frozen-lockfile --prefer-offline \
    --config.confirm-modules-purge=false --reporter=silent
}

# Prints each folder in the clone's node_modules/.pnpm of a package from the
# lockfile's patchedDependencies whose files are not patched. pnpm applies a
# patch in its build step, after it copies the package's files, so an install
# stopped between the two (a stalled one, GRE-3515) leaves the folder with the
# patched name but unpatched files. Later installs see the folder and keep it:
# the build then fails, e.g. TS2353 'spawnEnvironment' from acpx (GRE-3519).
preview_unpatched_dirs() {
  local lockfile="$PREVIEW_CODE_DIR/pnpm-lock.yaml" name hash file dir
  [ -f "$lockfile" ] || return 0
  command -v patch >/dev/null 2>&1 || { say "preview: no patch command; not checking that the dependency patches are applied" >&2; return 0; }
  while read -r name hash file; do
    for dir in "$PREVIEW_CODE_DIR/node_modules/.pnpm/${name//\//+}_patch_hash=$hash"*"/node_modules/${name%@*}"; do
      [ -d "$dir" ] || continue
      patch -p1 -R --dry-run -s -f -d "$dir" <"$PREVIEW_CODE_DIR/$file" >/dev/null 2>&1 || printf '%s\n' "$dir"
    done
  done < <(perl -ne '
    if (/^patchedDependencies:/) { $in = 1; next }
    next unless $in;
    last if /^\S/;
    if (/^  \x27?(.+?)\x27?:\s*$/) { ($name, $hash) = ($1, undef) }
    elsif (/^    hash: (\S+)/) { $hash = $1 }
    elsif (/^    path: (\S+)/ && defined $hash) { print "$name $hash $1\n" }
  ' "$lockfile")
}

# Removes unpatched folders (see preview_unpatched_dirs) so pnpm copies and
# patches them again, then installs once more. Start fails if one is still
# unpatched, before any data is copied.
preview_check_patches() {
  local bad dir
  bad="$(preview_unpatched_dirs)"
  [ -n "$bad" ] || return 0
  say "preview: these packages are not patched, so they are installed again (GRE-3519):"
  say "$bad"
  while IFS= read -r dir; do rm -rf -- "$dir"; done <<<"$bad"
  if preview_install_once "$1"; then
    bad="$(preview_unpatched_dirs)"
    [ -n "$bad" ] || return 0
  fi
  die "pnpm install in $PREVIEW_CODE_DIR did not apply the dependency patches (see patches/); still not patched: $(printf '%s' "$bad" | paste -sd ' ' -). Nothing was copied (GRE-3519)."
}

# The quick checks before a start; sets START_COMMIT and START_SOURCE_URL.
# A background start runs them before it detaches, so their errors reach the
# caller, and again in the background.
start_checks() {
  local tag="$1"
  [ -n "$tag" ] || die "usage: greatstone-preview.sh start <tag>"
  if preview_running; then
    die "a preview of $(preview_state tag) is already running ($(preview_origin)); run 'greatstone-preview.sh stop' first."
  fi
  port_in_use "$PREVIEW_PORT" && die "port $PREVIEW_PORT is in use by another process."
  gs_tools_installed || exit 1
  case "$PREVIEW_ROOT/" in "$LIVE_DIR/"* | "$LIVE_DATA_DIR/"*) die "the preview folder must be outside the live folders." ;; esac
  [ -d "$LIVE_DATA_DIR/instances/$INSTANCE_ID" ] || die "no live data at $LIVE_DATA_DIR"
  START_SOURCE_URL="$(live_database_url)" \
    || die "the live database is not running. Start live first; the preview copies from the running database and never starts it."
  START_COMMIT="$(git -C "$RELEASE_REPO" rev-parse --verify --quiet "refs/tags/$tag^{commit}")" || die "unknown tag $tag"
}

cmd_start() {
  local tag="${1:-}"
  start_checks "$tag"
  local source_url="$START_SOURCE_URL" commit="$START_COMMIT"
  START_DEADLINE=$(( $(date +%s) + START_LIMIT_S ))
  end_left_step
  say "Preview $tag ($commit)"
  # Every pnpm step: no Corepack download prompt, which no one can answer
  # here, and the account's Corepack cache with the pinned pnpm, not the
  # agent's empty temp HOME, so nothing needs a download (GRE-3505).
  export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  if [ -z "${COREPACK_HOME:-}" ] && [ -d "${GS_USER_HOME:-}/.cache/node/corepack" ]; then
    export COREPACK_HOME="$GS_USER_HOME/.cache/node/corepack"
  fi

  # Code: our own clone, fetched from the local repository so unpushed rc-* tags work.
  mkdir -p "$PREVIEW_ROOT"
  local source_git
  source_git="$(cd "$RELEASE_REPO" && cd "$(git rev-parse --git-common-dir)" && pwd)"
  if [ ! -d "$PREVIEW_CODE_DIR/.git" ]; then
    git clone --quiet --no-checkout "$source_git" "$PREVIEW_CODE_DIR"
  fi
  git -C "$PREVIEW_CODE_DIR" fetch --quiet --force "$source_git" "refs/tags/$tag:refs/tags/$tag"
  git -C "$PREVIEW_CODE_DIR" checkout --quiet --force --detach "$commit"
  say "Code: $PREVIEW_CODE_DIR at $(git -C "$PREVIEW_CODE_DIR" rev-parse --short HEAD)"
  say "Installing dependencies..."
  preview_install

  # Data: a fresh copy every start. Files are copied read-only from live; the
  # database comes from a read-only backup of the running live database.
  # rsync -a keeps the modes of read-only folders (the skills runtime cache),
  # so the old copy must be made writable before it can be removed.
  [ -d "$PREVIEW_DATA_DIR" ] && chmod -R u+w "$PREVIEW_DATA_DIR"
  rm -rf "$PREVIEW_DATA_DIR" "$PREVIEW_ROOT/seed"
  mkdir -p "$PREVIEW_DATA_DIR" "$PREVIEW_ROOT/seed"
  run_step "the file copy" "$PREVIEW_ROOT" rsync -a \
    --exclude "/instances/*/db/" \
    --exclude "/instances/*/secrets/" \
    --exclude "/instances/*/locks/" \
    --exclude "/instances/*/runtime-services/" \
    --exclude "/instances/*/data/backups/" \
    --exclude "/instances/*/hot-restart-*.json" \
    --exclude "/instances/*/config.json" \
    --exclude "/instances/*/.env" \
    "$LIVE_DATA_DIR/" "$PREVIEW_DATA_DIR/"
  say "Files: copied to $PREVIEW_DATA_DIR (without the database, secrets, locks and backups)"
  # gs_db's command itself, so that the step's process group leader is node.
  PGPASSWORD="$(live_database_password)" run_step "the database copy (seed-preview)" "$GS_TOOLS_ROOT" \
    node cli/node_modules/tsx/dist/cli.mjs scripts/greatstone-db.ts seed-preview \
    --source-url "$source_url" \
    --target-db-dir "$PREVIEW_DATA_DIR/instances/$INSTANCE_ID/db" \
    --work-dir "$PREVIEW_ROOT/seed" \
    --rewrite-from "$LIVE_DATA_DIR" \
    --rewrite-to "$PREVIEW_DATA_DIR"

  # Server: the same start command as live, in its own process group so that
  # stop can end the server and its database together.
  say "Starting the preview on $PREVIEW_URL (log: $PREVIEW_LOG)"
  set -m
  (cd "$PREVIEW_CODE_DIR" && exec env -i "${PREVIEW_ENV[@]}" pnpm dev:once --data-dir "$PREVIEW_DATA_DIR") >"$PREVIEW_LOG" 2>&1 &
  local pid=$!
  set +m
  write_preview_state "$tag" "$commit" "$pid" "$(dirname "$source_git")"
  record_release_repo "$(dirname "$source_git")"

  for _ in $(seq 1 150); do
    sleep 2
    kill -0 "$pid" 2>/dev/null || die "the preview server exited; see $PREVIEW_LOG"
    if [ "$(health_commit "$PREVIEW_URL")" = "$commit" ]; then
      say "Preview is up: $PREVIEW_URL runs $tag ($commit). Agents are off."
      say "$(preview_migrations)"
      return 0
    fi
  done
  die "the preview did not report $tag within 5 minutes; see $PREVIEW_LOG. Stop it with: scripts/greatstone-preview.sh stop"
}

# Starts the preview in the background and returns at once (GRE-3502). A start
# copies the live data and takes 8 to 12 minutes, longer than an agent run: on
# 31 Oct and 1 Nov 2026 the end of the run killed the start mid-copy (GRE-3438,
# GRE-3493). After the quick checks, the preview lock is handed to a copy of
# this script in a session of its own that ignores hangups and logs to
# start.log; `status` reads that log.
#
# The server stops what a run leaves behind: every process with the run's
# GSAM_RUN_ID (or its legacy alias) unless its command or folder is in ~/GSAM
# (server/src/services/run-process-cleanup.ts). On 1 Nov 2026 that stopped the
# background start, which ran in the worktree, and left its `pnpm install` in
# ~/GSAM/preview/code running alone (GRE-3505). So the background start runs
# in ~/GSAM/preview without those variables; it gets the run and issue as
# GS_PREVIEW_RUN_ID and GS_PREVIEW_ISSUE_ID, and `stop` ends what it leaves.
# The legacy alias is found by its value, as the rebrand guard forbids its name
# (as in greatstone-test-gate.sh).
#
# The server also removes the run's own folders when the run ends: its temp
# HOME (with the pnpm store in XDG_DATA_HOME), its scratch TMPDIR and its
# GitHub launcher folder. On 1 Nov 2026 the background `pnpm install` lost its
# store and temp folder that way and waited for ever (GRE-3525). So the
# background start gets the account HOME and a TMPDIR in ~/GSAM/preview, and no
# variable that points into one of the run's folders. The GSAM_* settings stay:
# these scripts read them (GSAM_RUN_SCRATCH_DIR keeps a scratch clone out of
# release.conf) and nothing writes into them. PATH stays too: a missing folder
# in it is skipped.
cmd_start_background() {
  local tag="${1:-}" pid owner="$GS_ROOT/locks/preview.lock/owner" start_id run_id issue_id name dir
  local run_unsets=(-u GSAM_RUN_ID) run_dirs=()
  start_checks "$tag"
  mkdir -p "$PREVIEW_ROOT/tmp"
  start_id="$(date -u +%Y%m%dT%H%M%SZ)-$$"
  run_id="$(printf '%s' "${GSAM_RUN_ID:-}" | tr -d '\r\n')"
  issue_id="$(printf '%s' "${GSAM_TASK_ID:-}" | tr -d '\r\n')"
  if [ -n "${GSAM_RUN_ID:-}" ]; then
    for dir in "$HOME" "${TMPDIR:-}" "${GSAM_RUN_SCRATCH_DIR:-}" "${GSAM_TASK_SCRATCH_DIR:-}" "${GSAM_SCRATCH_DIR:-}" \
      "${GSAM_TMPDIR:-}" "${GSAM_GITHUB_LAUNCHER_DIR:-}"; do
      dir="${dir%/}"
      # Never the account home, /tmp, or a folder that holds or lies in the GSAM root.
      case "$dir" in "" | /tmp | "${GS_USER_HOME:-}" | "$GS_ROOT"/*) continue ;; esac
      case "$GS_ROOT/" in "$dir"/*) continue ;; esac
      run_dirs+=("$dir")
    done
    for name in $(compgen -e); do
      case "$name" in
        *_RUN_ID) [ "${!name}" = "$GSAM_RUN_ID" ] && run_unsets+=(-u "$name") ;;
        PATH | GSAM_*) ;;
        *) for dir in "${run_dirs[@]+"${run_dirs[@]}"}"; do
             case "${!name}" in "$dir" | "$dir"/*) run_unsets+=(-u "$name"); break ;; esac
           done ;;
      esac
    done
  fi
  (cd "$PREVIEW_ROOT" && exec env "${run_unsets[@]}" HOME="${GS_USER_HOME:-$HOME}" TMPDIR="$PREVIEW_ROOT/tmp" \
    GS_PREVIEW_RUN_ID="$run_id" GS_PREVIEW_ISSUE_ID="$issue_id" \
    nohup perl -MPOSIX -e 'POSIX::setsid() >= 0 or die "preview: cannot start a session of its own: $!\n"; exec @ARGV or die "preview: $!\n"' \
    bash "$GS_SCRIPT_DIR/$(basename "${BASH_SOURCE[0]}")" _start-detached "$tag" "$start_id") </dev/null >"$START_LOG" 2>&1 &
  pid=$!
  printf 'pid=%s\nstart_id=%s\ntag=%s\ncommit=%s\nlog=%s\nstarted_at=%s\nrun_id=%s\nissue_id=%s\n' "$pid" "$start_id" "$tag" "$START_COMMIT" \
    "$START_LOG" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$run_id" "$issue_id" >"$START_STATE_FILE"
  # The lock now names the background start, which removes it when it ends.
  sed "s/^pid=.*/pid=$pid/" "$owner" >"$owner.tmp" && mv "$owner.tmp" "$owner"
  trap - EXIT
  sleep 1
  if ! start_running && ! grep -q '^Preview is up: ' "$START_LOG" 2>/dev/null; then
    tail -n 5 "$START_LOG" >&2
    die "the background start of $tag ended at once; see $START_LOG"
  fi
  say "Starting the preview of $tag ($START_COMMIT) in the background: pid $pid, log $START_LOG"
  say "It takes 8 to 12 minutes and goes on after this shell or agent run ends."
  say "Next: 'scripts/greatstone-preview.sh wait' waits until it is up (exit 0) or failed (exit 1), at most 15 minutes;"
  say "give '--timeout-seconds N' below your tool's time limit, or run it in the background. 'status' checks once. Do not start it again."
}

# The background start: waits until the preview lock names it, records its own
# pid in start.state, then starts. When it is stopped, it stops its step too.
start_detached() {
  local tag="${1:-}" owner="$GS_ROOT/locks/preview.lock/owner"
  for _ in $(seq 1 100); do
    [ "$(sed -n 's/^pid=//p' "$owner" 2>/dev/null)" = "$$" ] && break
    sleep 0.1
  done
  [ "$(sed -n 's/^pid=//p' "$owner" 2>/dev/null)" = "$$" ] \
    || die "the preview lock was not handed to this background start (pid $$); nothing was changed. Start again."
  trap "rm -rf '$GS_ROOT/locks/preview.lock'" EXIT
  trap 'stop_start_step; die "the background start was stopped (SIGTERM)."' TERM
  sed "s/^pid=.*/pid=$$/" "$START_STATE_FILE" >"$START_STATE_FILE.tmp" && mv "$START_STATE_FILE.tmp" "$START_STATE_FILE"
  cmd_start "$tag"
}

# The last background start, from start.log: "up" once it logged "Preview is
# up" and the preview runs, "starting" while it runs, else "failed" and why.
# Prints nothing when there was none since the last stop. The log is read again
# after the worker is found gone: it logs "Preview is up" and then exits, and a
# worker that did both between the two reads was shown failed (GRE-9198).
start_status() {
  [ -f "$START_STATE_FILE" ] || return 0
  local log what reason="" pid step="" tail_lines=""
  log="$(start_state log)" pid="$(start_state pid)"
  if ! grep -q '^Preview is up: ' "$log" 2>/dev/null && pid="$(start_worker_pid)"; then
    what=starting reason="$(tail -n 1 "$log" 2>/dev/null || true)"
  elif pid="$(start_state pid)"; grep -q '^Preview is up: ' "$log" 2>/dev/null; then
    if preview_running; then what=up; else what=failed reason="it was up, but the preview server no longer runs; see $PREVIEW_LOG"; fi
  else
    pid="$(start_state pid)"
    what=failed reason="$(grep '^preview: ' "$log" 2>/dev/null | tail -n 1 || true)"
    [ -n "$reason" ] || reason="it stopped before the preview was up"
    tail_lines="$(grep -v '^preview: ' "$log" 2>/dev/null | tail -n 5 || true)"
    # A start stopped by force leaves its step running; stop ends it.
    step="$(sed -n '1p' "$START_STEP_FILE" 2>/dev/null || true)"
    if [ -n "$step" ] && kill -0 -- "-${step%% *}" 2>/dev/null; then
      step="its step '${step#* }' still runs (process group ${step%% *}); 'greatstone-preview.sh stop' ends it."
    else
      step=""
    fi
  fi
  say "Start:      $what ($(start_state tag), pid $pid, $(started_by start_state); log: $log)"
  [ -z "$reason" ] || say "            $reason"
  [ -z "$step" ] || say "            $step"
  [ -z "$tail_lines" ] || { say "            last lines of the log:"; printf '%s\n' "$tail_lines" | sed 's/^/              /'; }
}

cmd_status() {
  start_status
  if ! preview_running; then
    start_running || say "No preview is running."
    return 0
  fi
  local commit started
  commit="$(health_commit "$PREVIEW_URL")"
  started="$(preview_state started_at)"
  say "Preview: $PREVIEW_URL"
  say "  tag:        $(preview_state tag)"
  say "  commit:     ${commit:-<no answer from /api/health>} (expected $(preview_state commit))"
  say "  process:    $(preview_state pid) (started $started)"
  say "  origin:     $(preview_origin)"
  say "  data:       $PREVIEW_DATA_DIR"
  say "  agents off: HEARTBEAT_SCHEDULER_ENABLED=false GSAM_RESTORE_IN_PROGRESS=true"
  say "  $(preview_migrations)"
  node --input-type=module -e '
    const [base, since] = process.argv.slice(1);
    const get = async (path) => {
      const response = await fetch(base + path);
      if (!response.ok) throw new Error(`GET ${path} answered HTTP ${response.status}`);
      return response.json();
    };
    try {
      const companies = await get("/api/companies");
      if (!Array.isArray(companies) || !Number.isFinite(Date.parse(since))) throw new Error("invalid preview count input");
      let started = 0, active = 0;
      for (const company of companies) {
        if (typeof company?.id !== "string" || !company.id) throw new Error("invalid company list");
        const path = `/api/companies/${encodeURIComponent(company.id)}/heartbeat-runs?limit=200`;
        const listRuns = async (filter, matches) => {
          const runs = await get(`${path}&${filter}`);
          const list = Array.isArray(runs) ? runs : (runs?.runs ?? runs?.items);
          if (!Array.isArray(list) || list.length >= 200) throw new Error("run list is unavailable or truncated");
          if (list.some((run) => !Number.isFinite(Date.parse(run?.createdAt)) || typeof run?.status !== "string" || !matches(run))) {
            throw new Error("invalid filtered run list");
          }
          return list;
        };
        started += (await listRuns(`since=${encodeURIComponent(since)}`, (run) => Date.parse(run.createdAt) >= Date.parse(since))).length;
        active += (await listRuns("status=queued,running", (run) => run.status === "queued" || run.status === "running")).length;
      }
      console.log(`  agent runs: ${started} started since the preview started, ${active} queued or running`);
    } catch (error) {
      console.error(`preview run count: ${error.message}`);
      process.exitCode = 1;
    }
  ' "$PREVIEW_URL" "$started" || say "  agent runs: unknown (query failed)"
}

# Waits for the background start: checks it as `status` does every
# GSAM_PREVIEW_WAIT_INTERVAL_S seconds (default 15), prints one line per check,
# and ends at "up" (exit 0), "failed" (exit 1) or the timeout (exit 1). Agents
# wrote this loop by hand in each run and got it wrong once (GRE-7106). It only
# reads, so a tool time limit that stops it changes nothing; it never starts,
# stops or takes the lock.
cmd_wait() {
  local limit=900 interval="${GSAM_PREVIEW_WAIT_INTERVAL_S:-15}" began elapsed out what
  local usage="usage: greatstone-preview.sh wait [--timeout-seconds N]"
  while [ $# -gt 0 ]; do
    case "$1" in
      --timeout-seconds) [ $# -ge 2 ] || die "$usage"; limit="$2"; shift 2 ;;
      --timeout-seconds=*) limit="${1#*=}"; shift ;;
      *) die "$usage" ;;
    esac
  done
  [[ "$limit" =~ ^[1-9][0-9]*$ ]] || die "--timeout-seconds takes a whole number of seconds above 0, not '$limit'."
  began=$(date +%s)
  while :; do
    elapsed=$(( $(date +%s) - began ))
    out="$(start_status)"
    # start_status's first line is "Start:      <up|starting|failed> (...)".
    what="$(printf '%s\n' "$out" | sed -n '1s/^Start: *\([a-z]*\) .*/\1/p')"
    case "$what" in
      up)
        printf '%s\n' "$out"
        say "Preview is up after ${elapsed}s: $PREVIEW_URL runs $(preview_state tag)."
        return 0 ;;
      failed)
        printf '%s\n' "$out"
        die "the start of $(start_state tag) failed after ${elapsed}s; see the lines above and $(start_state log)." ;;
      starting)
        say "wait: ${elapsed}s of ${limit}s: starting ($(tail -n 1 "$(start_state log)" 2>/dev/null || true))" ;;
      *)
        # No background start on record: the queue's own start runs in the
        # foreground, and stop forgets the start.
        if preview_running; then
          say "No background start is on record, but a preview runs: $PREVIEW_URL runs $(preview_state tag)."
          return 0
        fi
        die "no start is on record and no preview runs; start one with 'greatstone-preview.sh start <tag>'." ;;
    esac
    [ "$elapsed" -lt "$limit" ] \
      || die "the preview of $(start_state tag) was not up within the timeout of ${limit} seconds (--timeout-seconds); it is still starting. Wait again or check with 'greatstone-preview.sh status'; do not start it again."
    sleep "$interval"
  done
}

# The preview is a copy of the live data, so its Experimental switches are the
# ones on in live. Runs the candidate's test files for each switch that is on
# (tests/release-switch-tests/switch-tests.json) and fails, naming the switch
# and the test, when one fails (GRE-101). The report is saved next to the log.
cmd_switch_tests() {
  preview_running || die "no preview is running; start the candidate first."
  local report="$PREVIEW_ROOT/switch-tests-$(preview_state tag).json" code=0
  node "$GS_TOOLS_ROOT/tests/release-switch-tests/run.mjs" \
    --repo "$PREVIEW_CODE_DIR" --settings-url "$PREVIEW_URL" --json "$report" || code=$?
  if [ ! -f "$report" ]; then
    say "No report was written to $report; the switch tests did not run."
    [ "$code" -ne 0 ] || code=1
    return "$code"
  fi
  say "Report: $report"
  return "$code"
}

cmd_stop() {
  end_left_step
  rm -f "$START_STATE_FILE"
  if ! preview_running; then
    say "No preview is running."
    rm -f "$PREVIEW_STATE_FILE"
    return 0
  fi
  local pid
  pid="$(preview_state pid)"
  say "Stopping the preview (process group $pid)..."
  kill -TERM -- "-$pid" 2>/dev/null || true
  # Wait for the whole group, not just its leader: the dev runner in it starts
  # the server in a process group of its own and needs time to stop it (up to
  # ~20s, then it kills it). Killing the runner early would leave that server
  # unsupervised.
  for _ in $(seq 1 30); do
    kill -0 -- "-$pid" 2>/dev/null || break
    sleep 1
  done
  kill -KILL -- "-$pid" 2>/dev/null || true
  # The preview database, if it outlived the server.
  local pgpid
  pgpid="$(sed -n 1p "$PREVIEW_DATA_DIR/instances/$INSTANCE_ID/db/postmaster.pid" 2>/dev/null || true)"
  if [ -n "$pgpid" ] && kill -0 "$pgpid" 2>/dev/null; then
    kill -INT "$pgpid" 2>/dev/null || true
    for _ in $(seq 1 20); do kill -0 "$pgpid" 2>/dev/null || break; sleep 1; done
  fi
  rm -f "$PREVIEW_STATE_FILE"
  if port_in_use "$PREVIEW_PORT"; then
    die "port $PREVIEW_PORT is still in use; check with: lsof -nP -iTCP:$PREVIEW_PORT -sTCP:LISTEN"
  fi
  say "Preview stopped."
}

# Playwright's default browser folder in the account home (not $HOME).
shared_browsers_path() {
  case "$(uname -s)" in
    Darwin) printf '%s/Library/Caches/ms-playwright' "${GS_USER_HOME:-$HOME}" ;;
    *) printf '%s/.cache/ms-playwright' "${GS_USER_HOME:-$HOME}" ;;
  esac
}

# Screenshots one page of the running preview at laptop and phone size, named
# after the preview's tag, for the preview check (GRE-606). Only ever opens
# http://localhost:3200: any other port, from the caller or the state file, is
# refused, so it can never shoot the live app on 3100.
cmd_shot() {
  local page="${1:-}" name="${2:-}"
  [ -n "$page" ] && [ -n "$name" ] || die "usage: greatstone-preview.sh shot <page path> <name>"
  case "$page" in /*) ;; *) die "the page path must start with /, e.g. /GRE/issues" ;; esac
  [[ "$name" =~ ^[A-Za-z0-9._-]+$ ]] || die "the name may use only letters, digits, '.', '_' and '-'."
  [ "$PREVIEW_PORT" = 3200 ] || die "shot only opens the preview on port 3200, not port $PREVIEW_PORT."
  preview_running || die "no preview is running; start one with 'greatstone-preview.sh start <tag>'."
  local port tag
  port="$(preview_state port)"
  [ "$port" = 3200 ] || die "the running preview is on port ${port:-<unknown>}; shot only opens port 3200."
  tag="$(preview_state tag)"
  [[ "$tag" =~ ^[A-Za-z0-9._-]+$ ]] || die "the preview state has no usable tag ('$tag')."
  local dir="$PREVIEW_ROOT/shots"
  local laptop="$dir/$tag-$name-laptop.png" phone="$dir/$tag-$name-phone.png"
  local console_log="$dir/$tag-$name-console.txt"
  mkdir -p "$dir"
  # Agent runs have a temp HOME, so Playwright's default browser folder is new
  # and empty in each run. Use the account's own folder instead, where a
  # one-time install puts the browser (GRE-732).
  export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$(shared_browsers_path)}"
  (cd "$GS_TOOLS_ROOT" && node scripts/preview-shot.mjs "http://localhost:3200$page" "$laptop" "$phone" "$console_log") \
    || die "the screenshot of http://localhost:3200$page failed."
  say "$laptop"
  say "$phone"
  say "$console_log"
}

# Runs your own Playwright script against the preview (a walk-through that
# `shot` cannot do: open a drawer, click through a mode), with the preview
# code's dependencies. The copy sits in $PREVIEW_CODE_DIR/scripts for the run,
# so `import ... from "@playwright/test"` and "./chromium-libs.mjs" resolve.
# On 15 Oct 2026 Flint put such scripts in ~/GSAM/live/scripts to borrow
# live's dependencies, and the release refused live's "local changes".
cmd_script() {
  local file="${1:-}"
  [ -f "$file" ] || die "usage: greatstone-preview.sh script <file.mjs> [args...]"
  shift
  preview_running || die "no preview is running; start one with 'greatstone-preview.sh start <tag>'."
  local copy="$PREVIEW_CODE_DIR/scripts/_agent-$$-$(basename "$file")"
  cp "$file" "$copy"
  trap "rm -f '$copy'" EXIT
  export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$(shared_browsers_path)}"
  (cd "$PREVIEW_CODE_DIR" && node "$copy" "$@")
}

# Prints the preview check's evidence for one tag as a Markdown table: one row
# per shot name with its laptop and phone files, the console errors (console
# and uncaught page errors) and failed requests counted from its console file,
# and "check" when either is above 0 or a file is missing (GRE-700). Shots of
# other tags are left out. Only reads ~/GSAM/preview/shots: writes nothing and
# opens no port. The tag is the running preview's unless one is given.
cmd_evidence() {
  local tag="${1:-}"
  if [ -z "$tag" ]; then
    preview_running || die "no preview is running; give the tag: greatstone-preview.sh evidence <tag>"
    tag="$(preview_state tag)"
  fi
  [[ "$tag" =~ ^[A-Za-z0-9._-]+$ ]] || die "the tag may use only letters, digits, '.', '_' and '-' ('$tag')."
  local dir="$PREVIEW_ROOT/shots" names
  names="$(
    shopt -s nullglob
    for f in "$dir/$tag-"*-laptop.png "$dir/$tag-"*-phone.png "$dir/$tag-"*-console.txt; do
      f="${f#"$dir/$tag-"}"
      f="${f%-laptop.png}"; f="${f%-phone.png}"; f="${f%-console.txt}"
      printf '%s\n' "$f"
    done | sort -u
  )"
  if [ -z "$names" ]; then
    say "No shots for $tag in $dir."
    return 0
  fi
  say "Preview evidence for $tag ($dir)"
  say ""
  say "| Shot | Laptop | Phone | Console errors | Failed requests | Result |"
  say "|---|---|---|---|---|---|"
  local name laptop phone console_log errors failed result
  while IFS= read -r name; do
    laptop="$tag-$name-laptop.png" phone="$tag-$name-phone.png" console_log="$dir/$tag-$name-console.txt"
    result=ok
    [ -f "$dir/$laptop" ] || { laptop="missing"; result=check; }
    [ -f "$dir/$phone" ] || { phone="missing"; result=check; }
    if [ -f "$console_log" ]; then
      errors="$(grep -cE '^\[[^]]*\] (console|pageerror): ' "$console_log" || true)"
      failed="$(grep -cE '^\[[^]]*\] http [0-9]+: ' "$console_log" || true)"
      [ "$errors" -eq 0 ] && [ "$failed" -eq 0 ] || result=check
    else
      errors="no console file" failed="no console file" result=check
    fi
    say "| $name | $laptop | $phone | $errors | $failed | $result |"
  done <<<"$names"
}

# start, switch-tests and stop take the preview lock: one at a time, so one
# cannot remove the data copy or stop the server another is using (gs_lock).
preview_lock() { LOCK_PROBLEM="$(gs_lock preview "$@")" || die "$LOCK_PROBLEM"; trap "rm -rf '$GS_ROOT/locks/preview.lock'" EXIT; }

# While a release-queue request is past "queued", the preview is the queue's:
# an agent run's start, switch-tests or stop is refused, so it cannot take the
# preview from the release or stop the queue's own (GRE-2486). The queue's own
# steps set GSAM_RELEASE_QUEUE_ITEM; people (no GSAM_RUN_ID) are not stopped.
queue_guard() {
  [ -n "${GSAM_RUN_ID:-}" ] && [ -z "${GSAM_RELEASE_QUEUE_ITEM:-}" ] || return 0
  local releasing
  releasing="$(GSAM_ROOT="$GS_ROOT" node "$(dirname "${BASH_SOURCE[0]}")/greatstone-release-queue.mjs" releasing 2>/dev/null)" || return 0
  die "The release queue is releasing $releasing; its own preview covers this. Check the queue status: node scripts/greatstone-release-queue.mjs status"
}

case "${1:-}" in
  start)
    queue_guard
    if start_running; then
      die "a start of $(start_state tag) already runs in the background (pid $(start_state pid), $(started_by start_state)); follow it with 'greatstone-preview.sh status' (log: $(start_state log)). Not starting another."
    fi
    preview_lock "$@"
    shift
    if [ -n "${GSAM_RELEASE_QUEUE_ITEM:-}" ]; then
      rm -f "$START_STATE_FILE"
      cmd_start "$@"
    else
      cmd_start_background "$@"
    fi ;;
  _start-detached) shift; start_detached "$@" ;;
  status) cmd_status ;;
  wait) shift; cmd_wait "$@" ;;
  switch-tests) queue_guard; preview_lock "$@"; cmd_switch_tests ;;
  shot) shift; cmd_shot "$@" ;;
  script) shift; cmd_script "$@" ;;
  evidence) shift; cmd_evidence "$@" ;;
  stop) queue_guard; preview_lock "$@"; cmd_stop ;;
  *) die "usage: greatstone-preview.sh start <tag> | status | wait [--timeout-seconds N] | switch-tests | shot <page path> <name> | script <file.mjs> [args] | evidence [<tag>] | stop" ;;
esac
