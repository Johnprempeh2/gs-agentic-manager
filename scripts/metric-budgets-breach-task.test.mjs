// Run: node --test scripts/metric-budgets-breach-task.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { KEYSTONE_AGENT_ID } from "./gsam-create-review-issue.mjs";
import { TASK_TITLE, run } from "./metric-budgets-breach-task.mjs";

const EVEREST = "984cbd30-8f71-4d80-a19e-a7d934e8e694";
const PLATFORM = "3429e204-0cb7-4d02-8fd2-945b1061f26a";
const ENV = { GSAM_API_URL: "http://gsam.test/api", GSAM_API_KEY: "k", GSAM_COMPANY_ID: "c1", GSAM_RUN_ID: "r1" };
const URL = "https://github.com/o/r/actions/runs/";
// Monday 06:00 UTC, ten hours after the Sunday 20:00 cron that runRow() started.
const NOW = Date.parse("2026-12-21T06:00:00Z");

const runRow = (id, conclusion, status = "completed", createdAt = "2026-12-20T20:00:00Z") => ({
  databaseId: id,
  status,
  conclusion,
  url: `${URL}${id}`,
  createdAt,
  headSha: "abcdef0123456789",
});

function fakeGh(latest) {
  const calls = [];
  const gh = (args) => {
    calls.push(args.join(" "));
    if (args[1] === "list") return JSON.stringify(latest ? [latest] : []);
    if (args.includes("--json")) {
      return JSON.stringify({
        jobs: [
          { name: "definitions", steps: [{ name: "tests", conclusion: "success" }] },
          {
            name: "ui-budgets",
            steps: [
              { name: "Measure S2 (issue detail and board)", conclusion: "success" },
              { name: "Enforce CI budgets", conclusion: "failure" },
              { name: "Upload", conclusion: "skipped" },
            ],
          },
        ],
      });
    }
    return [
      "ui-budgets\tEnforce CI budgets\t2026-12-21T04:30:00.1234567Z s2-issue-detail-p95   812   600   FAIL",
      "ui-budgets\tEnforce CI budgets\t2026-12-21T04:30:00.1234567Z skill-prep-warm-median  40  100  PASS",
      "ui-budgets\tEnforce CI budgets\t2026-12-21T04:30:00.1234567Z omitted budget task-chat-busy-reprojected: re-check due since 2026-12-14, re-add it or set a new date",
    ].join("\n");
  };
  return { gh, calls };
}

function fakeApi({ issues = [], comments = [] } = {}) {
  const calls = [];
  const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data) });
  const impl = async (url, init = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, url, body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers });
    if (method === "GET" && url.includes("/issues?q=")) return json(issues);
    if (method === "GET" && url.endsWith("/comments")) return json(comments);
    if (url.endsWith("/agents")) return json([{ id: EVEREST, name: "Everest", status: "idle" }, { id: KEYSTONE_AGENT_ID, name: "Keystone", status: "idle" }]);
    if (url.endsWith("/projects")) return json([{ id: PLATFORM, name: "GS Agentic Manager platform" }]);
    if (method === "POST" && url.endsWith("/issues")) return json({ id: "new", identifier: "GRE-9999" }, 201);
    if (method === "POST" && url.endsWith("/comments")) return json({ id: "c" }, 201);
    return json({ error: "not found" }, 404);
  };
  return { impl, calls, posts: () => calls.filter((c) => c.method === "POST") };
}

const quiet = () => {};

test("no scheduled run yet: nothing is sent", async () => {
  const api = fakeApi();
  const res = await run([], { env: ENV, fetchImpl: api.impl, gh: fakeGh(null).gh, log: quiet, now: NOW });
  assert.equal(res.action, "none");
  assert.equal(api.calls.length, 0);
});

test("newest run more than 3 days old reads as stale, not as a pass, and sends nothing", async () => {
  const api = fakeApi({ issues: [{ id: "open", identifier: "GRE-2", title: TASK_TITLE, status: "todo" }] });
  const out = [];
  // Last week's pass: the cron did not start this week (GRE-9675).
  const lastWeek = runRow(20, "success", "completed", "2026-12-13T20:00:00Z");
  const res = await run([], { env: ENV, fetchImpl: api.impl, gh: fakeGh(lastWeek).gh, log: (l) => out.push(l), now: NOW });
  assert.equal(res.action, "stale");
  assert.equal(api.calls.length, 0);
  assert.ok(out.some((l) => l.startsWith("STALE: newest scheduled run 20 started 7.4 days ago")));
  assert.ok(!out.some((l) => l.startsWith("PASS")));
});

test("a run just under 3 days old is fresh and read as normal", async () => {
  const api = fakeApi();
  const fresh = runRow(21, "success", "completed", "2026-12-18T06:00:01Z");
  const res = await run([], { env: ENV, fetchImpl: api.impl, gh: fakeGh(fresh).gh, log: quiet, now: NOW });
  assert.equal(res.action, "pass");
});

test("run still in progress: nothing is sent", async () => {
  const api = fakeApi();
  const res = await run([], { env: ENV, fetchImpl: api.impl, gh: fakeGh(runRow(5, null, "in_progress")).gh, log: quiet, now: NOW });
  assert.equal(res.action, "pending");
  assert.equal(api.calls.length, 0);
});

test("first failure creates one task with the run link, failed step and FAIL line, Keystone review", async () => {
  const api = fakeApi();
  const { gh, calls } = fakeGh(runRow(11, "failure"));
  const res = await run([], { env: ENV, fetchImpl: api.impl, gh, log: quiet, now: NOW });
  assert.equal(res.action, "created");
  assert.ok(calls[0].includes("--event schedule --branch main"));
  const posts = api.posts();
  assert.equal(posts.length, 1);
  const p = posts[0].body;
  assert.equal(p.title, TASK_TITLE);
  assert.equal(p.assigneeAgentId, EVEREST);
  assert.equal(p.projectId, PLATFORM);
  assert.equal(p.executionPolicy.stages.at(-1).participants[0].agentId, KEYSTONE_AGENT_ID);
  assert.match(p.description, /\[run 11\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/11\)/);
  assert.match(p.description, /ui-budgets: Enforce CI budgets \(failure\)/);
  assert.match(p.description, /s2-issue-detail-p95 +812 +600 +FAIL/);
  assert.match(p.description, /omitted budget task-chat-busy-reprojected: re-check due since 2026-12-14/, "an overdue omitted budget reaches the task (GRE-9301)");
  assert.doesNotMatch(p.description, /skill-prep-warm-median/);
  assert.doesNotMatch(p.description, /Upload/);
  assert.equal(posts[0].headers["X-Paperclip-Run-Id"], "r1");
});

test("second failing week comments on the open task instead of opening another", async () => {
  const api = fakeApi({
    issues: [
      { id: "old", identifier: "GRE-1", title: TASK_TITLE, status: "done" },
      { id: "open", identifier: "GRE-2", title: TASK_TITLE, status: "in_progress" },
      { id: "other", identifier: "GRE-3", title: `${TASK_TITLE} (copy)`, status: "todo" },
    ],
    comments: [{ body: "Weekly Metric budgets run **failure**: [run 11](x)" }],
  });
  const res = await run([], { env: ENV, fetchImpl: api.impl, gh: fakeGh(runRow(12, "failure")).gh, log: quiet, now: NOW });
  assert.equal(res.action, "commented");
  assert.equal(res.issue, "GRE-2");
  const posts = api.posts();
  assert.equal(posts.length, 1);
  assert.ok(posts[0].url.endsWith("/api/issues/open/comments"));
  assert.match(posts[0].body.body, /\[run 12\]/);
});

test("the same failed run twice adds nothing the second time", async () => {
  const api = fakeApi({
    issues: [{ id: "open", identifier: "GRE-2", title: TASK_TITLE, status: "todo" }],
    comments: [{ body: "Weekly Metric budgets run **failure**: [run 12](x)" }],
  });
  const res = await run([], { env: ENV, fetchImpl: api.impl, gh: fakeGh(runRow(12, "failure")).gh, log: quiet, now: NOW });
  assert.equal(res.action, "already-reported");
  assert.equal(api.posts().length, 0);
});

test("the run that opened the task is not added again as a comment", async () => {
  const api = fakeApi({
    issues: [{ id: "open", identifier: "GRE-2", title: TASK_TITLE, status: "todo", description: "... [run 12](x) ..." }],
  });
  const res = await run([], { env: ENV, fetchImpl: api.impl, gh: fakeGh(runRow(12, "failure")).gh, log: quiet, now: NOW });
  assert.equal(res.action, "already-reported");
  assert.equal(api.posts().length, 0);
});

test("a timed-out or cancelled run counts as a failure", async () => {
  const api = fakeApi();
  const res = await run([], { env: ENV, fetchImpl: api.impl, gh: fakeGh(runRow(13, "timed_out")).gh, log: quiet, now: NOW });
  assert.equal(res.action, "created");
  assert.match(api.posts()[0].body.description, /\*\*timed_out\*\*/);
});

test("pass with an open task notes the pass once; pass with none sends nothing", async () => {
  const open = fakeApi({ issues: [{ id: "open", identifier: "GRE-2", title: TASK_TITLE, status: "todo" }] });
  const res = await run([], { env: ENV, fetchImpl: open.impl, gh: fakeGh(runRow(14, "success")).gh, log: quiet, now: NOW });
  assert.equal(res.action, "pass-noted");
  assert.equal(open.posts().length, 1);
  assert.match(open.posts()[0].body.body, /passed: \[run 14\]/);

  const none = fakeApi();
  const res2 = await run([], { env: ENV, fetchImpl: none.impl, gh: fakeGh(runRow(14, "success")).gh, log: quiet, now: NOW });
  assert.equal(res2.action, "pass");
  assert.equal(none.posts().length, 0);
});

test("dry run on a failure prints the task and sends nothing", async () => {
  const api = fakeApi();
  const out = [];
  const res = await run(["--dry-run"], { env: ENV, fetchImpl: api.impl, gh: fakeGh(runRow(15, "failure")).gh, log: (l) => out.push(l), now: NOW });
  assert.equal(res.action, "created");
  assert.equal(api.posts().length, 0);
  assert.ok(out.some((l) => l.startsWith("[dry run] would create task")));
});
