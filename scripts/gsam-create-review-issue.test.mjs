// Run: node --test scripts/gsam-create-review-issue.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { KEYSTONE_AGENT_ID, run } from "./gsam-create-review-issue.mjs";

const BEACON = "a5dab1d1-75ea-48f4-9e58-c63e4f42ee26";
const MIKEY = "8950d7f0-4d3b-40b0-93d8-b67aead0a2f7";
const PLATFORM = "3429e204-0cb7-4d02-8fd2-945b1061f26a";
const ENV = {
  GSAM_API_URL: "http://gsam.test/api",
  GSAM_API_KEY: "test-key",
  GSAM_COMPANY_ID: "company-1",
  GSAM_RUN_ID: "run-1",
};
const BODY = "Fix `foo()` and `\"bar\"`.\n\n```sh\necho '$HOME' `date`\n```\n\tTabs, unicode é, no trailing trim  \n";

function fakeFetch() {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? "GET", headers: init.headers, body: init.body });
    const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data) });
    if (url.endsWith("/agents")) {
      return json([
        { id: KEYSTONE_AGENT_ID, name: "Keystone", status: "idle" },
        { id: BEACON, name: "Beacon", status: "idle" },
        { id: MIKEY, name: "Mikey", status: "running" },
      ]);
    }
    if (url.endsWith("/projects")) return json([{ id: PLATFORM, name: "GS Agentic Manager platform" }]);
    if (url.endsWith("/issues") && init.method === "POST") return json({ id: "new-id", identifier: "GRE-9999" }, 201);
    return json({ error: "not found" }, 404);
  };
  return { impl, calls };
}

function withBodyFile(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), "gsam-create-review-issue-"));
  const file = path.join(dir, "body.md");
  writeFileSync(file, BODY, "utf8");
  return Promise.resolve(fn(file)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

test("dry run: body from file unchanged, Keystone review stage, isolated workspace, no parent, nothing sent", () =>
  withBodyFile(async (file) => {
    const { impl, calls } = fakeFetch();
    const out = [];
    const { payload } = await run(
      ["--title", "T", "--body-file", file, "--assignee", "beacon", "--dry-run"],
      { env: ENV, fetchImpl: impl, log: (l) => out.push(l) },
    );
    assert.equal(payload.description, BODY);
    assert.equal(JSON.parse(out[0]).description, BODY);
    assert.equal(payload.parentId, null);
    assert.equal(payload.status, "todo");
    assert.equal(payload.projectId, PLATFORM);
    assert.equal(payload.assigneeAgentId, BEACON);
    assert.equal(payload.executionWorkspacePreference, "isolated_workspace");
    assert.deepEqual(payload.executionPolicy.stages, [
      { type: "review", approvalsNeeded: 1, participants: [{ type: "agent", agentId: KEYSTONE_AGENT_ID }] },
    ]);
    assert.ok(calls.every((c) => c.method === "GET"), "dry run must not POST");
  }));

test("extra reviewer gets its own review stage before Keystone's", () =>
  withBodyFile(async (file) => {
    const { impl } = fakeFetch();
    const { payload } = await run(
      ["--title", "T", "--body-file", file, "--assignee", "Beacon", "--extra-reviewer", "Mikey", "--dry-run"],
      { env: ENV, fetchImpl: impl, log: () => {} },
    );
    assert.deepEqual(
      payload.executionPolicy.stages.map((s) => s.participants.map((p) => p.agentId)),
      [[MIKEY], [KEYSTONE_AGENT_ID]],
    );
  }));

test("unknown agent name fails with a clear message and sends nothing", () =>
  withBodyFile(async (file) => {
    const { impl, calls } = fakeFetch();
    await assert.rejects(
      run(["--title", "T", "--body-file", file, "--assignee", "Beacon", "--extra-reviewer", "Mickey"], {
        env: ENV,
        fetchImpl: impl,
        log: () => {},
      }),
      /--extra-reviewer: no agent named "Mickey"\. Known agents: Beacon, Keystone, Mikey/,
    );
    await assert.rejects(
      run(["--title", "T", "--body-file", file, "--assignee", "Nobody"], { env: ENV, fetchImpl: impl, log: () => {} }),
      /--assignee: no agent named "Nobody"/,
    );
    assert.ok(calls.every((c) => c.method === "GET"), "a failed lookup must not POST");
  }));

test("real run POSTs the same payload with the run id header and prints the identifier", () =>
  withBodyFile(async (file) => {
    const { impl, calls } = fakeFetch();
    const out = [];
    const { identifier, payload } = await run(["--title", "T", "--body-file", file, "--assignee", BEACON, "--priority", "high"], {
      env: ENV,
      fetchImpl: impl,
      log: (l) => out.push(l),
    });
    const post = calls.find((c) => c.method === "POST");
    assert.equal(post.url, "http://gsam.test/api/companies/company-1/issues");
    assert.equal(post.headers["X-Paperclip-Run-Id"], "run-1");
    assert.deepEqual(JSON.parse(post.body), payload);
    assert.equal(JSON.parse(post.body).description, BODY);
    assert.equal(payload.priority, "high");
    assert.equal(identifier, "GRE-9999");
    assert.deepEqual(out, ["GRE-9999"]);
  }));

test("missing required arguments fail before any request", async () => {
  const { impl, calls } = fakeFetch();
  await assert.rejects(run(["--title", "T", "--assignee", "Beacon"], { env: ENV, fetchImpl: impl }), /--body-file is required/);
  await assert.rejects(
    run(["--title", "T", "--body-file", "x", "--assignee", "B", "--priority", "urgent"], { env: ENV, fetchImpl: impl }),
    /--priority must be one of/,
  );
  assert.equal(calls.length, 0);
});
