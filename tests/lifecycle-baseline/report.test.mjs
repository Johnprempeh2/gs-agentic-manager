import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize, classifyFailed } from "./report.mjs";
import { childEnv, ensureBuiltPackages } from "./preflight.mjs";
import { lanes, scenarios } from "./inventory.mjs";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("inventory references executable files and unique scenario IDs", () => {
  assert.equal(new Set(scenarios.map((s) => s.id)).size, scenarios.length);
  for (const s of scenarios)
    for (const r of s.coverage) {
      assert.ok(lanes[r.lane].files.includes(r.file));
      assert.ok(existsSync(r.file), r.file);
    }
});
test("absent lane is unmeasured; absent evidence in an executed lane fails closed", () => {
  assert.equal(
    summarize({})[0].coverage.find((c) => c.lane === "unit").status,
    "not_run",
  );
  assert.equal(
    summarize({ unit: { testResults: [] } })[0].coverage.find(
      (c) => c.lane === "unit",
    ).status,
    "harness_evidence_failure",
  );
});
test("pass, assertion failure and skip remain distinct", () => {
  for (const [status, expected] of [
    ["passed", "pass"],
    ["failed", "assertion_failure"],
    ["pending", "unavailable_prerequisite"],
  ]) {
    const rows = summarize({
      unit: {
        testResults: [
          {
            name: "/repo/tests/lifecycle-baseline/authority.test.ts",
            status: "passed",
            assertionResults: [{ fullName: "LCA-01 complete", status }],
          },
        ],
      },
    });
    assert.equal(
      rows[0].coverage.find((c) => c.lane === "unit").status,
      expected,
    );
  }
});

test("an unrelated failed assertion does not erase a passing scenario in the same file", () => {
  const rows = summarize({
    unit: {
      testResults: [
        {
          name: "/repo/tests/lifecycle-baseline/authority.test.ts",
          status: "failed",
          assertionResults: [
            { fullName: "LCA-01 complete", status: "passed" },
            { fullName: "LCA-02 wording", status: "failed" },
          ],
        },
      ],
    },
  });
  assert.equal(rows[0].coverage.find((c) => c.lane === "unit").status, "pass");
  assert.equal(
    rows[1].coverage.find((c) => c.lane === "unit").status,
    "assertion_failure",
  );
});

// GRE-7513: environment faults seen in a fresh agent worktree on 6 Dec.
const unresolvedSdk =
  'Error: Failed to resolve entry for package "@greatstone/plugin-sdk". The package may have incorrect main/module/exports specified in its package.json.';
const emptyIdent =
  "Error: Command failed: git commit -m init\nfatal: empty ident name (for <>) not allowed";
test("environment faults map to harness_evidence_failure, not assertion_failure", () => {
  for (const message of [unresolvedSdk, emptyIdent]) {
    assert.equal(
      classifyFailed([{ status: "failed", failureMessages: [message] }]),
      "harness_evidence_failure",
      message,
    );
    const rows = summarize({
      unit: {
        testResults: [
          {
            name: "/repo/tests/lifecycle-baseline/authority.test.ts",
            status: "failed",
            assertionResults: [
              { fullName: "LCA-01 complete", status: "failed", failureMessages: [message] },
            ],
          },
        ],
      },
    });
    assert.equal(
      rows[0].coverage.find((c) => c.lane === "unit").status,
      "harness_evidence_failure",
    );
  }
});
test("a behaviour failure beside an environment fault stays an assertion_failure", () => {
  assert.equal(
    classifyFailed([
      { status: "failed", failureMessages: [unresolvedSdk] },
      { status: "failed", failureMessages: ["AssertionError: expected 'todo' to be 'done'"] },
    ]),
    "assertion_failure",
  );
  assert.equal(classifyFailed([{ status: "failed" }]), "assertion_failure");
});
test("child env drops empty git identity variables and keeps set ones", () => {
  const env = childEnv({
    GIT_AUTHOR_NAME: "",
    GIT_AUTHOR_EMAIL: "",
    GIT_COMMITTER_NAME: "Summit",
    GIT_COMMITTER_EMAIL: "",
    PATH: "/bin",
  });
  assert.deepEqual(env, { GIT_COMMITTER_NAME: "Summit", PATH: "/bin" });
});
test("preflight builds a missing package and reports one it cannot build", () => {
  const root = mkdtempSync(join(tmpdir(), "lifecycle-preflight-"));
  try {
    const calls = [];
    const [missing] = ensureBuiltPackages(root, {
      spawn: (...args) => (calls.push(args), { status: 1, signal: null }),
    });
    assert.equal(calls[0][0], "pnpm");
    assert.deepEqual(calls[0][1], ["--filter", "@greatstone/plugin-sdk", "build"]);
    assert.equal(missing.status, "missing");
    assert.match(missing.error, /build exit 1/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
