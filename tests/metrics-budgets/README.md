# Metric budgets

`budgets.json` holds one budget per tracked number. Each budget records its
baseline, the margin added to it and the limit that results. `check.mjs`
compares saved reports against those limits. It exits nonzero when a value
is over its limit or missing, when a ci row is below its minimum sample size,
or when its report is too old or undated (see Measured column). A weekly row
below its minimum sample size is not judged (see Not enough data).

```sh
pnpm test:metrics                                  # checker and definition tests
pnpm perf:issue-detail && pnpm perf:task-chat      # produce S2 + task-chat reports
pnpm bench:skill-prep                              # produce the skill preparation report
pnpm metrics:budgets --group ci                    # enforce CI budgets
pnpm metrics:collect && pnpm metrics:budgets --group weekly   # enforce R1/R2/S1
```

Use `--input <name>=<path>` to point a budget input at another report, and
`--budgets <file>` to use another budget file (for example, a CI-runner
calibration).

## Not enough data

A weekly row whose sample is under `minSamples` prints `NOT ENOUGH DATA` with
the sample size, is listed after the table, and does not fail the group
(GRE-7658). Quiet weeks are normal on this instance, and a FAIL every quiet
week made a real breach look like the same noise. A missing sample count, a
stale report and every ci row still fail closed. Limits and `minSamples` are
unchanged.

The R2 unattended recovery share needs 20 failures with an issue, and a quiet
week has 2 to 6. When the 7-day window is short of that, `metrics:collect`
takes the share over the last 28 days, saves the window as
`r2.recoveryWindowDays` (the 7-day figures stay in `r2.recoveryInWindow`), and
the check prints the window on that row. The platform failure rate stays on 7
days. A 28-day window still under 20 is NOT ENOUGH DATA.

## Watch mark

The table shows each budget's `baseline` and the value as a multiple of it
(`x baseline`; `-` when there is no baseline or it is 0). A passing value at
2x baseline or more (0.7x or less for a `min` floor) prints `PASS (watch)`.
The exit code does not change. Summit opens a look-into task for each watch
row in the weekly report, and the owning engineer does the fix.

## Loose mark

A passing value under 0.5x baseline (over 1.5x for a `min` floor) prints
`PASS (LOOSE)`, and a `LOOSE:` line after the table lists those rows. The
number has improved so much that the limit, set from the old baseline, would
let a later change give back the whole gain and still pass. The exit code
does not change. The weekly tracked-numbers routine lists LOOSE rows; Summit
then re-baselines each one (S2: 4 runs x 20 samples; weekly rows: a fresh
week from `metrics:collect`), writes the new baseline, samples and margin in
the budget file, and tightens the limit. Budgets only get tighter (register
row 197, GRE-7051).

## Measured column

Each row shows how long ago its report was measured (the report's
`measuredAt`). Report paths are fixed and overwritten in place, so a skipped
collect step would otherwise leave last week's file to be judged. A row
FAILs when its report is older than `reportMaxAgeHours` for its group in the
budget file (weekly: 48 h; ci: 6 h), with the reason `report is N h old
(limit M h)`. A report with no readable `measuredAt` fails too (`report has
no measuredAt`), and so does a group with no limit in the budget file. The
Measured column marks those rows `STALE`, and a `STALE:` line follows the
table. `pnpm test:metrics:s2` fails the same way and prints the age on its
`measured:` line. Fix: collect or measure again, then rerun the check
(register row 102, GRE-837).

A report file that is not there is marked `MISSING` and fails its row, and a
`MISSING:` line after the table names it. The weekly workflow runs "Enforce CI
budgets" with `if: always()`, so when one measuring step fails, the reports
that were written are still judged and the job still fails (register row 942,
GRE-9917).

## Omitted budgets

A budget left out of a budget file (too noisy on that machine, or blocked by
a bug) is written under that file's `omitted` list, so the gap is visible and
has a date to come back:

```json
"omitted": [
  { "id": "task-chat-busy-reprojected", "reason": "saturates at 72-100 % on the runner until the GRE-9262 fix", "recheckAfter": "2027-01-11", "waitsOn": "GRE-9262" }
]
```

- `id`: the budget id, as in `budgets.json`. It must not also be under `budgets`.
- `reason`: why the row is out.
- A trigger, at least one of: `recheckAfter` (`YYYY-MM-DD`, UTC) and
  `waitsOn` (a `GRE-` id). `waitsOn` is recorded for people; the check does
  not look its status up, so give a date as well when you can.

From the `recheckAfter` date on, `check.mjs` prints one line per entry,
`omitted budget <id>: re-check due since <date>, re-add it or set a new date`,
and exits 1, the same as a stale report. In the weekly `metric-budgets.yml`
run that fails the job, so `scripts/metric-budgets-breach-task.mjs` opens (or
comments on) the breach task with that line. Before the date the entry is
quiet. An entry with no reason, no trigger, a bad date or id, or an id still
under `budgets` fails the check too. Every entry in the file is checked on
every run, whatever `--group` is. The S2 check prints the same lines. Fix:
measure the row and re-add it, or write a new date with the reason (GRE-9301).

## Groups

- **ci** — S2 (issue detail and board, p95 and median) and task-chat
  main-thread load. These are measured on a fresh seeded instance serving the
  built UI (`pnpm build` first), so any machine can reproduce them. They are
  enforced by `.github/workflows/metric-budgets.yml`, which runs the
  unthrottled profile only (`GSAM_ISSUE_PERF_PROFILES=unthrottled`, n=20).
  The p95 tail is noisy, so its margin is wide. The median budgets are there
  to catch smaller regressions.
  The ci group also holds skill preparation (`skill-prep-warm-median`, `skill-prep-warm-max`,
  counted under S1 because it runs before every wake). `pnpm bench:skill-prep` times
  `listRuntimeSkillEntries` on an embedded Postgres with the bundled skills plus 99
  fixtures (1 cold and 10 warm samples) and writes `test-results/skill-prep/metrics.json`.
  `pnpm bench:skill-prep --slow[=ms]` adds a delay (default 1000 ms) to each timed call
  to show the budget failing (GRE-7191).
  The workflow runs every Sunday at 20:00 UTC (and by hand), so a start that
  GitHub delays by hours still ends before the Monday 06:00 routine (GRE-9675). The weekly
  tracked-numbers routine then runs `node scripts/metric-budgets-breach-task.mjs`
  (`--dry-run` to preview). It reads the latest scheduled run on main. If that run
  started more than 3 days ago, it prints `STALE` and changes nothing: last week's
  pass is not read as this week's. A failed,
  timed-out or cancelled run opens one task, "Metric budgets weekly run failed:
  UI speed or skill-prep budget broken" (default assignee Everest, who routes it
  to W3/W4), or comments on that task while it is open. A run already named on
  the task is not added again. A later pass is noted on the open task (GRE-9023).
- **weekly** — R1, R2 and S1. These need a real instance's run history, which
  CI does not have. The weekly routine runs `metrics:collect` against the
  local instance and then this check. A breach is reported on the weekly task.

## S2 check before merge (Keystone)

Keystone runs the S2 page-load check on each pull request that can change
the issue page or the board. Nothing runs it on GitHub per pull request.

```sh
pnpm metrics:s2-needed --pr 123     # "S2 page-load check needed: yes|no" and why
pnpm test:metrics:s2                # build UI, measure (n=20, unthrottled), check
pnpm test:metrics:s2 --metrics test-results/issue-detail-perf/metrics.json   # check only
```

`s2-paths.mjs` holds the path rule: `ui/**` (not tests, stories or docs), the
issue routes under `server/src/routes/`, `server/src/services/issues.ts`,
`server/src/middleware/**` (it runs on every API call; GRE-5505), the S2
harness, and these budget files. `s2-check.mjs` measures with the instance
data in `./tmp/s2-check-*` (deleted afterwards). It prints one PASS or FAIL
line that names each broken budget, and exits 1 on FAIL.

Under the verdict it prints the machine that took the numbers, from the
`host` block the harness writes to `metrics.json` (platform, arch, CPU count,
1-minute load average at start and end), next to the machine in the budget
file's `baselineRecorded.host`:

```
  host: linux x64, 24 cpu, load 4.1→6.3 (budgets calibrated on: Linux x86_64 WSL2, load 3-15)
```

A `NOTE` follows when platform or arch differ from the calibration machine, or
the load is above the calibrated range: a FAIL there may be the machine, not a
regression. An older report without `host` prints `host: not recorded`. The
host line never changes the exit code.

It judges against `budgets.keystone-host.json`, the S2 budgets calibrated on
the machine Keystone runs on (Linux, WSL2). It uses the same margins as
`budgets.json`. Pass `--budgets tests/metrics-budgets/budgets.json` to use the
Apple-silicon calibration. If the Keystone machine changes, recalibrate:
run `pnpm test:metrics:s2 --skip-build` five times on unchanged `main`, take
the median of each measure, and apply the margins.

## Margins

A margin must be wider than the noise between runs, or CI becomes flaky. p95
values get the widest margin, because the tail is the noisiest part. Each
budget's `margin` field states the reasoning, and `baseline` records what was
measured on the recorded date (see `baselineRecorded`). A budget whose
baseline came from a later window records it in `baselineWindow` and
`baselineSamples` (S1 uses the week to 2026-09-28; S1-work uses the week to
2026-10-05). Change a budget only
with a new measurement from the same command, and record the new baseline on
the tracking task.

Budgets are calibrated on the machine named in `baselineRecorded.machine`. A
slower CI runner needs its own calibration. Record a run there, then commit
the numbers as a separate budget file selected through the
`METRIC_BUDGETS_FILE` repository variable. Do not widen the shared margins
to hide the difference.

`budgets.ci-runner.json` is that file for the weekly `metric-budgets.yml` run
on `ubuntu-latest`, and the workflow uses it when the variable is unset
(GRE-9251). It is the median of 8 manual runs of the workflow; hosted runners
vary up to 2.4x run to run, so each margin is set from the worst run. The
task-chat reprojected row was left out until the GRE-9262 fix, because it
saturated near 100 % on the runner; it came back at a median of 59.7 % and was
re-added from its own 8 runs (GRE-9263). A row can be left out only with an
entry under `omitted` (see Omitted budgets). To recalibrate, run
`gh workflow run metric-budgets.yml --ref <branch>` about 8 times, download
each `metric-budgets` artifact, and take the median of each measure.
