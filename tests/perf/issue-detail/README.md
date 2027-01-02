# Issue-detail performance baseline

Run the repeatable baseline from the repository root:

```sh
pnpm exec playwright test --config tests/perf/issue-detail/playwright.config.ts
```

The rig starts an isolated seeded GS Agentic Manager instance, runs five samples for each scenario/profile, and writes median-ready raw data plus a Markdown table to `test-results/issue-detail-perf/`.

Scenarios:

- S1 warm in-app navigation: loads the Issues list, waits for it to settle
  (network idle, capped at 15 s), clears the waterfall, and clicks the seeded
  issue. The warm budgets judge this one. `issueDetailWarmSettle` is how long
  the list took to settle; `issueDetailWarmSettleCapped` counts samples that hit
  the cap, which should stay 0.
- S1e warm early click: the same, but clicks the moment the link is visible
  while the shell is still loading. Reported as
  `issueDetailWarmEarlyClick*` so the cost of an early click stays visible
  (GRE-8196). Its content-paint p95 has a budget (GRE-8409).
- S2 cold open: creates a fresh browser context and deep-links to the seeded issue.

Profiles:

- Unthrottled.
- Fast 4G network with 4x CPU slowdown.

Override the sample count (minimum five) or port when needed:

```sh
GSAM_ISSUE_PERF_RUNS=7 GSAM_ISSUE_PERF_PORT=3210 pnpm exec playwright test --config tests/perf/issue-detail/playwright.config.ts
```

Each sample in `baseline.json` lists the API calls that finished before content
paint (`apiPathsBeforeContentPaint`) and counts the script requests the open
itself started (`pageCodeRequestsBeforeContentPaint`). A warm open should start
none: the list fetches the task page first (GRE-2761). The count goes by
request start, because lazily imported chunks can report 0 bytes in the
DevTools protocol and drop out of the byte totals.

The harness stops its server with SIGTERM so embedded Postgres removes its
`/tmp/.s.PGSQL.<port>` socket. A killed cluster leaves the socket behind, and
after about 20 runs no port is left to start on. To check that back-to-back
runs leave nothing behind:

```sh
tests/perf/issue-detail/repeat-check.sh 25
```

It gives each run its own data dir and writes reports to
`test-results/issue-detail-repeat/`. Use `GSAM_ISSUE_PERF_OUTPUT_DIR` the same
way for any run alongside `pnpm test:metrics:s2`, which reads
`test-results/issue-detail-perf/metrics.json`.

Outputs include `baseline.md`, `baseline.json`, and a Chrome trace for the first run of each scenario/profile. Open `*.trace.json` in Chrome DevTools Performance to inspect the `issue-detail:*` user-timing marks.

## Large data: task list and long task (GRE-5821)

`large-data.perf.spec.ts` seeds 500 tasks and one task with 300 comments, then
cold-opens the task list and the long task five times each. "Ready" is when
the newest task (list) or newest comment (task) is on screen. Every API call
made until the page settles is recorded, so duplicate, waterfall and oversized
requests show up in `summary.json`. It also saves a 1440 and a 390 screenshot of each screen.

```sh
pnpm --filter @greatstone/ui build
pnpm exec playwright test --config tests/perf/issue-detail/playwright.config.ts large-data.perf.spec.ts
```

`GSAM_ISSUE_PERF_LARGE_ISSUES` and `GSAM_ISSUE_PERF_LARGE_COMMENTS` change the
seed size. `GSAM_ISSUE_PERF_TRACE=1` records each API call's JavaScript call
stack, including async parents, in `samples.json`.

## Busy task payload budget (GRE-9594)

`issue-payload.perf.spec.ts` seeds a task with 50 related tasks each way (50
tasks mention it, and it mentions 50 others), reads `GET /api/issues/:id` five
times for it and for a plain task, and fails when the busy task's response is
over the budget. Since GRE-9593 the read carries at most 20 related tasks each
way plus `outboundTotal` / `inboundTotal`; the rest pages from
`GET /api/issues/:id/related-work`. Bytes are the decoded JSON body.

```sh
pnpm perf:issue-detail:payload
```

| | Bytes |
| --- | --- |
| **Budget: busy task (50 each way)** | **20,480 (20 KiB)** |
| Baseline, busy task, capped | 16,063 |
| Baseline, plain task | 2,991 |
| Same busy task with the cap lifted | 35,041 (fails) |

Baseline 2026-12-22, 5 samples each, identical on every sample (byte size has
no run-to-run noise). The 20 KiB budget is the baseline plus about 27% for new
fields on the issue read. It sits just above the 20,000-byte budget in the mocked route test
(`issue-related-work-paging-routes.test.ts`). `GSAM_ISSUE_PERF_BUSY_RELATED`
changes the seed size (minimum 21) and `GSAM_ISSUE_PERF_BUSY_PAYLOAD_BUDGET_BYTES`
the budget. The run writes `test-results/issue-detail-perf/payload/payload.json`.
The weekly `metric-budgets.yml` `ui-budgets` job runs it after the S2 step and
uploads `payload.json` in the `metric-budgets` artifact (GRE-9864).

## Task layout stability

`layout-stability.spec.ts` exercises the real task route, including Inbox
navigation, with 160 Markdown comments and a resolved interaction. It delays
initial comments, tests failures and retry, tracks a reading anchor across
media growth, composer resizing, properties toggles, older-page loading and
Back navigation, and covers mobile reduced motion and explicit comment links.
The eight scenarios also exercise same-task hash navigation without remounting
on desktop and mobile, and stalled native/log reads that expose Retry after
the 15-second request deadline.
Videos and per-frame `layout.json` measurements are written under each test's
output directory. The two-pixel assertion measures a logical row's viewport
offset; total scroll offset legitimately changes when history is prepended.

To run against an existing **disposable local test-drive instance**:

```sh
GSAM_ISSUE_PERF_BASE_URL=http://127.0.0.1:3102 \
  pnpm exec playwright test --config tests/perf/issue-detail/playwright.config.ts layout-stability.spec.ts
```

The suite creates its own company and fixtures. The URL override accepts only
loopback origins and rejects remote hosts. Use a disposable local instance,
not a shared or production instance. Without the override, the harness starts its own
isolated instance as before. Live provider walkthroughs additionally require a
configured native GS Agentic Manager runner and Codex authentication; deterministic
browser fixtures do not substitute for watching an actual provider run.

For the live walkthrough, first assign a disposable task to a native GS Agentic Manager
runner configured with the Codex provider. Its scratch project should contain
a small `sum.mjs` fixture. The script sends a paced job, scrolls up, disconnects
and reconnects, steers a follow-up, and records through completion:

```sh
GSAM_LAYOUT_LIVE_URL=http://127.0.0.1:3102/LAY/issues/LAY-8 \
  node tests/perf/issue-detail/live-feed.walkthrough.mjs
```

Inspect `test-results/task-layout/live-acceptance/` for the video, screenshots,
per-frame positions, layout shifts, browser timing counters, and reading-anchor
measurement. The live script rejects non-local URLs and uses real provider
capacity. Review the video as well as the assertions: layout-shift scores alone
do not capture programmatic scrolling or replacement flashes.
