import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

const requestedRuns = Number(process.env.GSAM_ISSUE_PERF_RUNS ?? 5);
const RUNS = Number.isFinite(requestedRuns) ? Math.max(5, Math.floor(requestedRuns)) : 5;
// GSAM_ISSUE_PERF_OUTPUT_DIR keeps a parallel run (repeat-check.sh) off the report s2-check reads.
const OUTPUT_DIR = path.resolve(process.cwd(), process.env.GSAM_ISSUE_PERF_OUTPUT_DIR ?? "test-results/issue-detail-perf");
const PAGE_READY_TIMEOUT_MS = 90_000;
const HEADER_MEASURE = "issue-detail:navigate→header-paint";
const CONTENT_MEASURE = "issue-detail:navigate→content-paint";
const HEADER_MARK = "issue-detail:header-paint";
const CONTENT_MARK = "issue-detail:content-paint";
// The warm open measures in-app navigation, so it clicks once the list has settled
// (network idle) rather than the moment the link appears. The cap stops a page that
// never goes idle from hanging the run; capped samples are flagged (GRE-8199).
const SETTLE_CAP_MS = 15_000;

const S1_WARM = "S1 warm in-app navigation";
// Clicks the moment the link is visible, while the shell is still loading, so the
// cost of an early click stays visible. Reported only; budgets judge S1_WARM.
const S1_EARLY = "S1e warm early click";
const S2_COLD = "S2 cold open";
const SCENARIOS = [S1_WARM, S1_EARLY, S2_COLD] as const;
type Scenario = typeof SCENARIOS[number];
const SCENARIO_SLUGS: Record<Scenario, string> = { [S1_WARM]: "s1", [S1_EARLY]: "s1e", [S2_COLD]: "s2" };

type Profile = {
  name: "unthrottled" | "fast-4g-4x-cpu";
  latencyMs?: number;
  downloadBytesPerSecond?: number;
  uploadBytesPerSecond?: number;
  cpuSlowdownRate?: number;
};

type NetworkRecord = {
  requestId: string;
  url: string;
  method: string;
  type: string;
  encodedDataLength: number;
  mimeType?: string;
  status?: number;
  responseHeaders?: Record<string, string>;
  ttfbMs?: number;
  startedAtEpochMs?: number;
  completedAtEpochMs?: number;
};

type RunMetrics = {
  scenario: Scenario;
  profile: Profile["name"];
  run: number;
  // Warm opens: time from the link appearing to the click, and whether the settle cap ran out.
  settleMs: number | null;
  settleCapped: boolean | null;
  headerPaintMs: number;
  contentPaintMs: number;
  ttfbMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  requestCountBeforeContentPaint: number;
  apiRequestCountBeforeContentPaint: number;
  apiPathsBeforeContentPaint: string[];
  pageCodeRequestsBeforeContentPaint: number;
  pageCodePathsBeforeContentPaint: string[];
  bytesBeforeContentPaint: number;
  jsBytesBeforeContentPaint: number;
  issueApiTtfbMs: number | null;
  issueApiServerTiming: string | null;
};

type Seed = {
  companyId: string;
  prefix: string;
  issueId: string;
  identifier: string;
  title: string;
  boardIssueCount: number;
  boardMarkerTitles: string[];
};

type BoardMetrics = {
  scenario: "S3 board cold open";
  profile: Profile["name"];
  run: number;
  boardReadyMs: number;
};

// Ten per column equals the default column page size, so every seeded card renders.
const BOARD_ISSUES_PER_STATUS = 10;
const BOARD_STATUSES = ["backlog", "todo", "in_progress", "in_review", "blocked"] as const;

const ALL_PROFILES: Profile[] = [
  { name: "unthrottled" },
  {
    name: "fast-4g-4x-cpu",
    latencyMs: 50,
    downloadBytesPerSecond: Math.floor(9 * 1024 * 1024 / 8),
    uploadBytesPerSecond: Math.floor(1.5 * 1024 * 1024 / 8),
    cpuSlowdownRate: 4,
  },
];
// GSAM_ISSUE_PERF_PROFILES=unthrottled limits a run to named profiles (CI gates unthrottled only).
const requestedProfiles = process.env.GSAM_ISSUE_PERF_PROFILES?.split(",").map((name) => name.trim()).filter(Boolean);
const PROFILES = requestedProfiles?.length
  ? ALL_PROFILES.filter((profile) => requestedProfiles.includes(profile.name))
  : ALL_PROFILES;
if (requestedProfiles?.length && PROFILES.length !== requestedProfiles.length) {
  throw new Error(`Unknown GSAM_ISSUE_PERF_PROFILES entry; expected any of ${ALL_PROFILES.map((profile) => profile.name).join(", ")}`);
}
// Each run is four fresh-browser samples (about 1 s each unthrottled, far longer throttled); leave room for seeding.
const TEST_TIMEOUT_MS = 10 * 60_000 + RUNS * PROFILES.length * 4 * 60_000;

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

// Nearest-rank percentile; with the default five samples p95 is the slowest sample.
function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

function formatMs(value: number | null): string {
  return value === null ? "n/a" : `${Math.round(value)} ms`;
}

function formatBytes(value: number): string {
  return `${(value / 1024).toFixed(1)} KiB`;
}

async function seed(request: Page["request"]): Promise<Seed> {
  const companyResponse = await request.post("/api/companies", {
    data: { name: `Issue Perf ${Date.now()}` },
  });
  expect(companyResponse.ok(), await companyResponse.text()).toBe(true);
  const company = await companyResponse.json();

  // A new member's Getting started opens itself and navigates away from the page under test.
  // Start it, then archive its practice task so the board keeps only the seeded cards.
  for (const step of ["start", "practice/clear"]) {
    const response = await request.post(`/api/companies/${company.id}/onboarding/me/${step}`);
    expect(response.ok(), await response.text()).toBe(true);
  }

  const title = `Issue detail performance baseline ${Date.now()}`;
  const issueResponse = await request.post(`/api/companies/${company.id}/issues`, {
    data: {
      title,
      description: "A seeded issue description used to measure the first meaningful issue-detail content paint.\n\n".repeat(12),
      priority: "high",
      status: "todo",
    },
  });
  expect(issueResponse.ok(), await issueResponse.text()).toBe(true);
  const issue = await issueResponse.json();

  for (let index = 1; index <= 12; index += 1) {
    const commentResponse = await request.post(`/api/issues/${issue.id}/comments`, {
      data: { body: `Seeded performance comment ${index}: ${"content ".repeat(24)}` },
    });
    expect(commentResponse.ok(), await commentResponse.text()).toBe(true);
  }

  // A populated board: every open column carries cards. One card per column is
  // the readiness marker, so the board counts as loaded once all columns render.
  const boardMarkerTitles: string[] = [];
  for (const status of BOARD_STATUSES) {
    for (let index = 1; index <= BOARD_ISSUES_PER_STATUS; index += 1) {
      const boardTitle = `Board ${status} card ${index} ${Date.now()}`;
      const response = await request.post(`/api/companies/${company.id}/issues`, {
        // in_progress needs an assignee; the local-trusted board user avoids waking any agent.
        // blocked needs a reason, just like a board-created blocked card.
        data: {
          title: boardTitle,
          description: `Seeded board card for ${status}.`,
          priority: "medium",
          status,
          ...(status === "in_progress" ? { assigneeUserId: "local-board" } : {}),
          ...(status === "blocked" ? { unblockDescriptor: { owner: "board", action: "Seeded perf card" } } : {}),
        },
      });
      expect(response.ok(), await response.text()).toBe(true);
      if (index === BOARD_ISSUES_PER_STATUS) boardMarkerTitles.push(boardTitle);
    }
  }

  return {
    companyId: company.id,
    prefix: company.issuePrefix ?? company.prefix,
    issueId: issue.id,
    identifier: issue.identifier,
    title,
    boardIssueCount: BOARD_STATUSES.length * BOARD_ISSUES_PER_STATUS + 1,
    boardMarkerTitles,
  };
}

async function configureProfile(context: BrowserContext, page: Page, profile: Profile) {
  const session = await context.newCDPSession(page);
  await session.send("Network.enable");
  if (profile.latencyMs !== undefined) {
    await session.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: profile.latencyMs,
      downloadThroughput: profile.downloadBytesPerSecond,
      uploadThroughput: profile.uploadBytesPerSecond,
      connectionType: "cellular4g",
    });
    await session.send("Emulation.setCPUThrottlingRate", { rate: profile.cpuSlowdownRate });
  }
  return session;
}

async function installVitalObserver(page: Page, cold: boolean): Promise<void> {
  await page.addInitScript(({ coldStart }) => {
    if (coldStart) window.__GSAM_ISSUE_DETAIL_NAVIGATE_START__ = 0;
    (window as Window & { __issuePerfLcp?: number }).__issuePerfLcp = undefined;
    try {
      new PerformanceObserver((list) => {
        const latest = list.getEntries().at(-1);
        if (latest) (window as Window & { __issuePerfLcp?: number }).__issuePerfLcp = latest.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch {}
  }, { coldStart: cold });
}

async function startNetworkCapture(session: Awaited<ReturnType<typeof configureProfile>>) {
  const records = new Map<string, NetworkRecord>();
  let cdpEpochOffsetMs: number | null = null;
  session.on("Network.requestWillBeSent", (event) => {
    cdpEpochOffsetMs ??= event.wallTime * 1000 - event.timestamp * 1000;
    records.set(event.requestId, {
      requestId: event.requestId,
      url: event.request.url,
      method: event.request.method,
      type: event.type ?? "Other",
      encodedDataLength: 0,
      startedAtEpochMs: event.wallTime * 1000,
    });
  });
  session.on("Network.responseReceived", (event) => {
    const record = records.get(event.requestId);
    if (!record) return;
    record.mimeType = event.response.mimeType;
    record.status = event.response.status;
    record.responseHeaders = Object.fromEntries(
      Object.entries(event.response.headers).map(([key, value]) => [key.toLowerCase(), String(value)]),
    );
    if (event.response.timing) {
      record.ttfbMs = event.response.timing.receiveHeadersEnd - event.response.timing.sendStart;
    }
  });
  session.on("Network.loadingFinished", (event) => {
    const record = records.get(event.requestId);
    if (!record) return;
    record.encodedDataLength = event.encodedDataLength;
    if (cdpEpochOffsetMs !== null) record.completedAtEpochMs = cdpEpochOffsetMs + event.timestamp * 1000;
  });
  return records;
}

async function writeTrace(tracePath: string, metrics: RunMetrics, records: Map<string, NetworkRecord>) {
  await fs.mkdir(path.dirname(tracePath), { recursive: true });
  const traceEvents = [
    { name: "issue-detail:navigate", cat: "blink.user_timing", ph: "i", ts: 0, pid: 1, tid: 1, s: "t" },
    { name: HEADER_MEASURE, cat: "blink.user_timing", ph: "X", ts: 0, dur: metrics.headerPaintMs * 1000, pid: 1, tid: 1 },
    { name: CONTENT_MEASURE, cat: "blink.user_timing", ph: "X", ts: 0, dur: metrics.contentPaintMs * 1000, pid: 1, tid: 1 },
    ...[...records.values()].map((record, index) => ({
      name: record.url,
      cat: "loading",
      ph: "i",
      ts: index + 1,
      pid: 1,
      tid: 2,
      s: "t",
      args: { method: record.method, type: record.type, bytes: record.encodedDataLength, status: record.status },
    })),
  ];
  await fs.writeFile(tracePath, JSON.stringify({ traceEvents }));
}

// Cold opens are timed from browser navigation start (the paint marks' startTime), not from the
// page's own start mark: that mark is reset by any re-run of its effect (e.g. StrictMode in dev),
// which would silently drop bundle load from the number.
async function readPaintMetrics(page: Page, cold: boolean) {
  await page.waitForFunction((measureName) => performance.getEntriesByName(measureName).length > 0, CONTENT_MEASURE);
  await page.waitForTimeout(150);
  return page.evaluate(({ headerMeasure, contentMeasure, headerMark, contentMark, cold }) => {
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    const sinceNavigation = (mark: string) => performance.getEntriesByName(mark, "mark")[0]?.startTime ?? NaN;
    return {
      headerPaintMs: cold ? sinceNavigation(headerMark) : performance.getEntriesByName(headerMeasure)[0]?.duration ?? NaN,
      contentPaintMs: cold ? sinceNavigation(contentMark) : performance.getEntriesByName(contentMeasure)[0]?.duration ?? NaN,
      ttfbMs: navigation ? navigation.responseStart - navigation.requestStart : null,
      fcpMs: fcp?.startTime ?? null,
      lcpMs: (window as Window & { __issuePerfLcp?: number }).__issuePerfLcp ?? null,
      contentPaintEpochMs: performance.timeOrigin + (performance.getEntriesByName(contentMeasure)[0]?.startTime ?? 0) + (performance.getEntriesByName(contentMeasure)[0]?.duration ?? 0),
    };
  }, { headerMeasure: HEADER_MEASURE, contentMeasure: CONTENT_MEASURE, headerMark: HEADER_MARK, contentMark: CONTENT_MARK, cold });
}

function summarizeNetwork(records: Map<string, NetworkRecord>, seedData: Seed, contentPaintEpochMs: number) {
  const completed = [...records.values()].filter((record) =>
    record.encodedDataLength > 0
    && record.completedAtEpochMs !== undefined
    && record.completedAtEpochMs <= contentPaintEpochMs
  );
  const api = completed.filter((record) => new URL(record.url).pathname.startsWith("/api/"));
  const isScript = (record: NetworkRecord) => record.type === "Script" || record.mimeType?.includes("javascript");
  const scripts = completed.filter(isScript);
  // Script requests the open itself started. Counted by start, not bytes: lazily
  // imported chunks can report 0 bytes. A warm open from a list should start none,
  // because the list already fetched the task page (GRE-2761).
  const pageCode = [...records.values()].filter((record) =>
    isScript(record) && record.startedAtEpochMs !== undefined && record.startedAtEpochMs <= contentPaintEpochMs
  );
  const issueApi = completed.find((record) => {
    const pathname = new URL(record.url).pathname;
    return record.method === "GET" && (pathname === `/api/issues/${seedData.issueId}` || pathname === `/api/issues/${seedData.identifier}`);
  });
  return {
    requestCountBeforeContentPaint: completed.length,
    apiRequestCountBeforeContentPaint: api.length,
    // Which API calls the first paint waited on, so a count change names its request.
    apiPathsBeforeContentPaint: api.map((record) => `${record.method} ${new URL(record.url).pathname}${new URL(record.url).search}`),
    pageCodeRequestsBeforeContentPaint: pageCode.length,
    // Which chunks those were, so a count change names its file (GRE-10170).
    pageCodePathsBeforeContentPaint: pageCode.map((record) => new URL(record.url).pathname),
    bytesBeforeContentPaint: completed.reduce((sum, record) => sum + record.encodedDataLength, 0),
    jsBytesBeforeContentPaint: scripts.reduce((sum, record) => sum + record.encodedDataLength, 0),
    issueApiTtfbMs: issueApi?.ttfbMs ?? null,
    issueApiServerTiming: issueApi?.responseHeaders?.["server-timing"] ?? null,
  };
}

async function runScenario(browser: Browser, baseURL: string, seedData: Seed, profile: Profile, scenario: Scenario, run: number): Promise<RunMetrics> {
  const cold = scenario === S2_COLD;
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await installVitalObserver(page, cold);
  const session = await configureProfile(context, page, profile);
  const network = await startNetworkCapture(session);
  const tracePath = path.join(OUTPUT_DIR, `${SCENARIO_SLUGS[scenario]}-${profile.name}-run-${run}.trace.json`);
  let settleMs: number | null = null;
  let settleCapped: boolean | null = null;

  if (!cold) {
    await page.goto(`/${seedData.prefix}/issues`);
    const issueLink = page.locator("[data-inbox-issue-link]", { hasText: seedData.title }).first();
    await expect(issueLink).toBeVisible({ timeout: PAGE_READY_TIMEOUT_MS });
    if (scenario === S1_WARM) {
      const settleStart = Date.now();
      settleCapped = await page.waitForLoadState("networkidle", { timeout: SETTLE_CAP_MS }).then(() => false, () => true);
      settleMs = Date.now() - settleStart;
    }
    network.clear();
    await page.evaluate(() => {
      window.__GSAM_ISSUE_DETAIL_NAVIGATE_START__ = performance.now();
    });
    await issueLink.click();
  } else {
    await page.goto(`/${seedData.prefix}/issues/${seedData.identifier}`);
  }

  // The loading shell and the thread both render a header briefly; timing comes from user-timing marks.
  await expect(page.getByTestId("issue-detail-header").first()).toBeVisible({ timeout: PAGE_READY_TIMEOUT_MS });
  const paint = await readPaintMetrics(page, cold);
  const summary = summarizeNetwork(network, seedData, paint.contentPaintEpochMs);
  const { contentPaintEpochMs: _contentPaintEpochMs, ...reportedPaint } = paint;
  const scenarioPaint = cold
    ? reportedPaint
    : { ...reportedPaint, ttfbMs: null, fcpMs: null, lcpMs: null };
  const metrics = { scenario, profile: profile.name, run, settleMs, settleCapped, ...scenarioPaint, ...summary };
  if (run === 1) await writeTrace(tracePath, metrics, network);
  if (cold && profile.name === "unthrottled" && run === 1) {
    await page.screenshot({ path: path.join(OUTPUT_DIR, "issue-detail-loaded.png"), fullPage: true });
  }
  await context.close();

  expect(Number.isFinite(paint.headerPaintMs)).toBe(true);
  expect(Number.isFinite(paint.contentPaintMs)).toBe(true);
  return metrics;
}

async function runScenarioWithBrowserRetry(baseURL: string, seedData: Seed, profile: Profile, scenario: Scenario, run: number): Promise<RunMetrics> {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const sampleBrowser = await chromium.launch();
    try {
      return await runScenario(sampleBrowser, baseURL, seedData, profile, scenario, run);
    } catch (error) {
      const browserClosed = error instanceof Error
        && (/Target page, context or browser has been closed/.test(error.message) || /Channel closed/.test(error.message));
      if (!browserClosed || attempt === 2) throw error;
    } finally {
      await sampleBrowser.close().catch(() => undefined);
    }
  }
  throw new Error("Unreachable browser retry state");
}

async function prepareBoardStorageState(browser: Browser, baseURL: string, seedData: Seed): Promise<string> {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto(`/${seedData.prefix}/issues`);
  await page.getByRole("button", { name: "Board view" }).click();
  // The board defaults to "Recent", which hides backlog; the baseline timed every open column.
  await page.getByRole("group", { name: "Show tasks" }).getByRole("button", { name: "All", exact: true }).click();
  await expect(page.getByText(seedData.boardMarkerTitles[0]).first()).toBeVisible({ timeout: PAGE_READY_TIMEOUT_MS });
  const statePath = path.join(OUTPUT_DIR, "board-storage-state.json");
  await context.storageState({ path: statePath });
  await context.close();
  return statePath;
}

// Cold open of the issues board: navigation start until every open column shows its newest card.
async function runBoardSample(browser: Browser, baseURL: string, storageState: string, seedData: Seed, profile: Profile, run: number): Promise<BoardMetrics> {
  const context = await browser.newContext({ baseURL, storageState });
  const page = await context.newPage();
  await configureProfile(context, page, profile);
  await page.goto(`/${seedData.prefix}/issues`, { waitUntil: "commit" });
  const handle = await page.waitForFunction((titles) => {
    const text = document.body?.innerText ?? "";
    return titles.every((title) => text.includes(title)) ? performance.now() : false;
  }, seedData.boardMarkerTitles, { polling: "raf", timeout: PAGE_READY_TIMEOUT_MS });
  const boardReadyMs = Number(await handle.jsonValue());
  await context.close();
  expect(Number.isFinite(boardReadyMs)).toBe(true);
  return { scenario: "S3 board cold open", profile: profile.name, run, boardReadyMs };
}

function buildMetricsSummary(results: RunMetrics[], boardResults: BoardMetrics[]) {
  const stats = (values: number[]) => ({ n: values.length, medianMs: Math.round(median(values)), p95Ms: Math.round(percentile(values, 95)), maxMs: Math.round(Math.max(...values)) });
  const counts = (values: number[]) => ({ n: values.length, median: Math.round(median(values)), max: Math.max(...values) });
  return Object.fromEntries(PROFILES.map((profile) => {
    const samples = (scenario: Scenario) => results.filter((r) => r.profile === profile.name && r.scenario === scenario);
    return [profile.name, {
      issueDetailWarmContentPaint: stats(samples(S1_WARM).map((r) => r.contentPaintMs)),
      issueDetailColdContentPaint: stats(samples(S2_COLD).map((r) => r.contentPaintMs)),
      boardColdReady: stats(boardResults.filter((r) => r.profile === profile.name).map((r) => r.boardReadyMs)),
      issueDetailWarmPageCodeRequests: counts(samples(S1_WARM).map((r) => r.pageCodeRequestsBeforeContentPaint)),
      // How long the list took to settle before the warm click, and how many samples hit the cap.
      issueDetailWarmSettle: stats(samples(S1_WARM).map((r) => r.settleMs ?? NaN)),
      issueDetailWarmSettleCapped: counts(samples(S1_WARM).map((r) => (r.settleCapped ? 1 : 0))),
      issueDetailWarmEarlyClickContentPaint: stats(samples(S1_EARLY).map((r) => r.contentPaintMs)),
      issueDetailWarmEarlyClickPageCodeRequests: counts(samples(S1_EARLY).map((r) => r.pageCodeRequestsBeforeContentPaint)),
    }];
  }));
}

function buildMarkdown(results: RunMetrics[], boardResults: BoardMetrics[] = []): string {
  const rows = PROFILES.flatMap((profile) => SCENARIOS.map((scenario) => {
    const samples = results.filter((result) => result.profile === profile.name && result.scenario === scenario);
    const nullableMedian = (values: Array<number | null>) => {
      const present = values.filter((value): value is number => value !== null);
      return present.length > 0 ? median(present) : null;
    };
    const serverTimingMs = nullableMedian(samples.map((sample) => {
      const match = sample.issueApiServerTiming?.match(/dur=([0-9.]+)/);
      return match ? Number(match[1]) : null;
    }));
    return `| ${scenario} | ${profile.name} | ${samples.length} | ${formatMs(median(samples.map((sample) => sample.headerPaintMs)))} | ${formatMs(median(samples.map((sample) => sample.contentPaintMs)))} | ${formatMs(nullableMedian(samples.map((sample) => sample.ttfbMs)))} | ${formatMs(nullableMedian(samples.map((sample) => sample.fcpMs)))} | ${formatMs(nullableMedian(samples.map((sample) => sample.lcpMs)))} | ${Math.round(median(samples.map((sample) => sample.requestCountBeforeContentPaint)))} | ${Math.round(median(samples.map((sample) => sample.apiRequestCountBeforeContentPaint)))} | ${formatBytes(median(samples.map((sample) => sample.bytesBeforeContentPaint)))} | ${formatBytes(median(samples.map((sample) => sample.jsBytesBeforeContentPaint)))} | ${formatMs(nullableMedian(samples.map((sample) => sample.issueApiTtfbMs)))} | ${formatMs(serverTimingMs)} |`;
  }));
  return [
    "# Issue-detail performance baseline",
    "",
    `Runs per scenario/profile: ${RUNS}`,
    "",
    "| Scenario | Profile | N | Header paint | Content paint | TTFB | FCP | LCP | Requests before content | API requests before content | Bytes before content | JS bytes before content | GET issue TTFB | GET issue server timing |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows,
    "",
    "## Tracked number S2 (p95)",
    "",
    "| Profile | Measure | N | Median | p95 | Max |",
    "| --- | --- | ---: | ---: | ---: | ---: |",
    ...Object.entries(buildMetricsSummary(results, boardResults)).flatMap(([profile, measures]) =>
      Object.entries(measures).map(([measure, value]) => "medianMs" in value
        ? `| ${profile} | ${measure} | ${value.n} | ${formatMs(value.medianMs)} | ${formatMs(value.p95Ms)} | ${formatMs(value.maxMs)} |`
        : `| ${profile} | ${measure} (count) | ${value.n} | ${value.median} | - | ${value.max} |`)),
    "",
    "Raw samples and Chrome traces are in the same output directory.",
  ].join("\n");
}

test("issue-detail baseline", async ({ request, baseURL }) => {
  test.setTimeout(TEST_TIMEOUT_MS);
  expect(baseURL).toBeTruthy();
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const loadAtStart = os.loadavg()[0];
  const seedData = await seed(request);
  const results: RunMetrics[] = [];
  const boardResults: BoardMetrics[] = [];
  const setupBrowser = await chromium.launch();
  const boardState = await prepareBoardStorageState(setupBrowser, baseURL!, seedData).finally(() => setupBrowser.close());

  for (const profile of PROFILES) {
    for (let run = 1; run <= RUNS; run += 1) {
      for (const scenario of SCENARIOS) {
        results.push(await runScenarioWithBrowserRetry(baseURL!, seedData, profile, scenario, run));
      }
      const boardBrowser = await chromium.launch();
      try {
        boardResults.push(await runBoardSample(boardBrowser, baseURL!, boardState, seedData, profile, run));
      } finally {
        await boardBrowser.close().catch(() => undefined);
      }
    }
  }

  const report = buildMarkdown(results, boardResults);
  const summary = buildMetricsSummary(results, boardResults);
  await fs.writeFile(path.join(OUTPUT_DIR, "baseline.json"), JSON.stringify({ seed: seedData, results, boardResults }, null, 2));
  await fs.writeFile(path.join(OUTPUT_DIR, "metrics.json"), JSON.stringify({
    schema: "gsam.metrics.s2/v1",
    measuredAt: new Date().toISOString(),
    runsPerScenario: RUNS,
    boardIssueCount: seedData.boardIssueCount,
    // Which machine took the numbers and how busy it was (GRE-894).
    host: {
      platform: process.platform,
      arch: process.arch,
      cpus: os.cpus().length,
      loadAvg1mStart: Number(loadAtStart.toFixed(2)),
      loadAvg1mEnd: Number(os.loadavg()[0].toFixed(2)),
    },
    s2: summary,
  }, null, 2));
  await fs.writeFile(path.join(OUTPUT_DIR, "baseline.md"), report);
  console.log(`\n${report}\n`);
});
