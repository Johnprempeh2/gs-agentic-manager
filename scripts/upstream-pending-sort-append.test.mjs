// Tests for scripts/upstream-pending.sh --sort-append, against a fake `curl`
// that stands in for the GSAM document API (GRE-8899).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SCRIPT, BASE_ENV } from "./upstream-pending.fixture.mjs";

const REV = "52b3cdda-b924-48cf-8fa3-14c11be44452";
const doc = (body) => ({ title: "Upstream sort", format: "markdown", body, latestRevisionId: REV, latestRevisionNumber: 17 });

// A fake curl: GET writes state.doc to the -o file; PUT saves the sent body in
// put.json and answers state.putStatus. Every call goes to calls.txt.
function stubApi(state) {
  const dir = mkdtempSync(join(tmpdir(), "gs-sort-append-"));
  writeFileSync(join(dir, "state.json"), JSON.stringify(state));
  writeFileSync(
    join(dir, "curl.mjs"),
    `import fs from "node:fs";
const args = process.argv.slice(2);
const dir = ${JSON.stringify(dir)};
const state = JSON.parse(fs.readFileSync(dir + "/state.json", "utf8"));
const at = (flag) => { const i = args.indexOf(flag); return i < 0 ? null : args[i + 1]; };
const put = at("-X") === "PUT";
const url = args[args.length - 1];
fs.appendFileSync(dir + "/calls.txt", (put ? "PUT " : "GET ") + url + " " + args.filter((a) => a.startsWith("X-Paperclip-Run-Id")).join() + "\\n");
let status;
if (put) {
  fs.copyFileSync(at("--data-binary").slice(1), dir + "/put.json");
  status = state.putStatus ?? 200;
  fs.writeFileSync(at("-o"), JSON.stringify(status === 200 ? { latestRevisionNumber: 18 } : { error: "Document was updated by someone else" }));
} else {
  status = state.getStatus ?? 200;
  fs.writeFileSync(at("-o"), JSON.stringify(state.doc));
}
process.stdout.write(String(status));
`,
  );
  writeFileSync(join(dir, "curl"), `#!/usr/bin/env bash\nexec node ${JSON.stringify(join(dir, "curl.mjs"))} "$@"\n`);
  chmodSync(join(dir, "curl"), 0o755);
  const { BASH_ENV: _, ...env } = BASE_ENV;
  return {
    dir,
    env: { ...env, PATH: `${dir}:${process.env.PATH}`, GSAM_API_URL: "http://gsam.test/api", GSAM_API_KEY: "k", GSAM_RUN_ID: "run-1" },
    calls: () => (existsSync(join(dir, "calls.txt")) ? readFileSync(join(dir, "calls.txt"), "utf8") : ""),
    sent: () => JSON.parse(readFileSync(join(dir, "put.json"), "utf8")),
    lines: (text) => {
      writeFileSync(join(dir, "lines.txt"), text);
      return join(dir, "lines.txt");
    },
  };
}

// Run from the temp folder: the flag needs no git.
const append = (api, file) =>
  spawnSync("bash", [SCRIPT, "--sort-append", file], { cwd: api.dir, encoding: "utf8", env: api.env });

const BODY = "# Upstream sort\n\n```\nsorted-through abc1234 2026-12-01 GRE-82 baseline\nabc1234567 2026-12-14 skip ui we replaced\n```\n";
const URL = "http://gsam.test/api/issues/GRE-82/documents/upstream-sort";

test("--sort-append inserts the lines before the last closing fence and sends baseRevisionId", () => {
  const api = stubApi({ doc: doc(BODY) });
  try {
    const r = append(api, api.lines("def4567890 2026-12-16 take #25342 security port\n\ndef4567890 2026-12-16 take #25342 security port\n0123abc 2026-12-16 adapt #25479 Beacon, GRE-8793\n"));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "Appended 2 line(s) to GRE-82 upstream-sort, rev 17 -> 18.\n");
    assert.equal(api.calls(), `GET ${URL} X-Paperclip-Run-Id: run-1\nPUT ${URL} X-Paperclip-Run-Id: run-1\n`);
    const sent = api.sent();
    assert.equal(sent.baseRevisionId, REV);
    assert.equal(sent.title, "Upstream sort");
    assert.equal(sent.format, "markdown");
    assert.equal(
      sent.body,
      "# Upstream sort\n\n```\nsorted-through abc1234 2026-12-01 GRE-82 baseline\nabc1234567 2026-12-14 skip ui we replaced\n" +
        "def4567890 2026-12-16 take #25342 security port\n0123abc 2026-12-16 adapt #25479 Beacon, GRE-8793\n```\n",
    );
  } finally {
    rmSync(api.dir, { recursive: true, force: true });
  }
});

test("--sort-append uses the last fence pair and skips lines already in the block", () => {
  const api = stubApi({ doc: doc("```\nold 1\n```\n\nText.\n\n```\nabc1234567 2026-12-14 skip ui we replaced\n```") });
  try {
    const r = append(api, api.lines("abc1234567 2026-12-14 skip ui we replaced\ndef4567890 2026-12-16 skip docs only\n"));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Already there, not added: 1\./);
    assert.equal(api.sent().body, "```\nold 1\n```\n\nText.\n\n```\nabc1234567 2026-12-14 skip ui we replaced\ndef4567890 2026-12-16 skip docs only\n```");

    // Every line already there: no PUT.
    const again = stubApi({ doc: doc(BODY) });
    try {
      const r2 = append(again, again.lines("abc1234567 2026-12-14 skip ui we replaced\n"));
      assert.equal(r2.status, 0, r2.stderr);
      assert.match(r2.stdout, /^nothing to add/);
      assert.ok(!again.calls().includes("PUT"), again.calls());
    } finally {
      rmSync(again.dir, { recursive: true, force: true });
    }
  } finally {
    rmSync(api.dir, { recursive: true, force: true });
  }
});

test("--sort-append with no closing fence exits 2 and sends no PUT", () => {
  for (const body of ["# Upstream sort\n\n```\nabc1234567 2026-12-14 skip ui we replaced\n", "# Upstream sort\nno block at all\n"]) {
    const api = stubApi({ doc: doc(body) });
    try {
      const r = append(api, api.lines("def4567890 2026-12-16 take security port\n"));
      assert.equal(r.status, 2, r.stdout);
      assert.match(r.stderr, /no closing ``` fence; nothing written/);
      assert.equal(api.calls(), `GET ${URL} X-Paperclip-Run-Id: run-1\n`);
    } finally {
      rmSync(api.dir, { recursive: true, force: true });
    }
  }
});

test("--sort-append with a malformed line exits 2 and sends no PUT", () => {
  const api = stubApi({ doc: doc(BODY) });
  try {
    const r = append(api, api.lines("def4567890 2026-12-16 take security port\n16 Dec: took the port\n"));
    assert.equal(r.status, 2, r.stdout);
    assert.match(r.stderr, /nothing written:\n16 Dec: took the port$/m);
    assert.ok(!api.calls().includes("PUT"), api.calls());
  } finally {
    rmSync(api.dir, { recursive: true, force: true });
  }
});

test("--sort-append reports a revision conflict (409) and does not retry", () => {
  const api = stubApi({ doc: doc(BODY), putStatus: 409 });
  try {
    const r = append(api, api.lines("def4567890 2026-12-16 take security port\n"));
    assert.equal(r.status, 3, r.stdout);
    assert.match(r.stderr, /revision conflict \(HTTP 409\): GRE-82 upstream-sort changed after rev 17 was read\. Nothing written, not retried\./);
    assert.equal(r.stdout, "");
    assert.equal(api.calls(), `GET ${URL} X-Paperclip-Run-Id: run-1\nPUT ${URL} X-Paperclip-Run-Id: run-1\n`, "one PUT only");
  } finally {
    rmSync(api.dir, { recursive: true, force: true });
  }
});
