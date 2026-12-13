// Tests for scripts/upstream-pending.sh: the carried adapt list (--adapt-only, --check).
// Fixtures in upstream-pending.fixture.mjs.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { SCRIPT, git, fixture, run, runEnv, stubCurl } from "./upstream-pending.fixture.mjs";

test("--adapt-only reports rows whose task is done or cancelled, nothing when all are open", () => {
  const { dir, base, up } = fixture();
  try {
    writeFileSync(
      join(dir, "doc/upstream-adapt.txt"),
      `${up.plain.slice(0, 9)} 2026-11-16 GRE-5527 a\n` +
        `${up.security.slice(0, 9)} 2026-11-16 GRE-5527 b\n` +
        `${up.partial.slice(0, 9)} 2026-11-20 GRE-6000 c\n` +
        `${up.taken.slice(0, 9)} 2026-11-30 GRE-7000 d\n`,
    );
    const args = ["--base", base, "--main", "main", "--today", "2026-12-07", "--adapt-only"];
    // up.taken is ported already: its task (GRE-7000) is not looked up.
    const open = run(dir, ...args);
    const env = stubCurl(dir, { "GRE-5527": "in_progress", "GRE-6000": "todo" });
    assert.equal(runEnv(dir, env, ...args), open, "all open: nothing extra");
    assert.equal(
      execFileSync("sort", [join(dir, ".curl/urls.txt")], { encoding: "utf8" }),
      "http://gsam.test/api/issues/GRE-5527\nhttp://gsam.test/api/issues/GRE-6000\n",
      "one GET per task, /api not doubled",
    );
    writeFileSync(join(dir, ".curl/statuses.json"), JSON.stringify({ "GRE-5527": "done", "GRE-6000": "cancelled" }));
    const closed = runEnv(dir, env, ...args).split("\n");
    assert.equal(closed[0], "Carried adapt: 3, oldest 21 days.");
    assert.equal(closed[1], "orphan adapt: 3 rows on a closed task (GRE-5527, GRE-6000)");
    assert.deepEqual(closed.slice(2), open.split("\n").slice(1));
    writeFileSync(join(dir, ".curl/statuses.json"), JSON.stringify({ "GRE-5527": "done", "GRE-6000": "blocked" }));
    assert.match(runEnv(dir, env, ...args), /^orphan adapt: 2 rows on a closed task \(GRE-5527\)$/m);
    // A failed lookup warns and does not count the rows.
    writeFileSync(join(dir, ".curl/statuses.json"), JSON.stringify({ "GRE-6000": "done" }));
    const r = spawnSync("bash", [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env });
    assert.match(r.stdout, /^orphan adapt: 1 rows on a closed task \(GRE-6000\)$/m);
    assert.match(r.stderr, /no status for task GRE-5527/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("marks decided-adapt commits and counts them; --adapt-only skips the walk", () => {
  const { dir, base, up } = fixture();
  try {
    const short = (sha) => sha.slice(0, 7);
    // up.taken is in the file too: a landed port drops out of the carried list.
    writeFileSync(
      join(dir, "doc/upstream-adapt.txt"),
      `# comment\n${up.plain.slice(0, 9)} 2026-11-16 GRE-5527 port by hand\n` +
        `${up.security.slice(0, 9)} 2026-11-30 GRE-6000 checks only\n` +
        `${up.taken.slice(0, 9)} 2026-11-01 GRE-1 already ported\n` +
        `${up.skipped.slice(0, 9)} 16-11-2026 GRE-2 bad date\n`,
    );
    const out = run(dir, "--base", base, "--main", "main", "--today", "2026-12-03");
    assert.match(out, /^Carried adapt: 2, oldest 17 days\.$/m);
    assert.match(out, new RegExp(`^${short(up.plain)} .*  adapt \\(since 2026-11-16\\) GRE-5527$`, "m"));
    assert.match(out, new RegExp(`^${short(up.security)} .*  adapt \\(since 2026-11-30\\) GRE-6000$`, "m"));
    assert.match(out, /Pending: 2\./, "adapt commits stay pending");
    const only = run(dir, "--base", base, "--main", "main", "--today", "2026-12-03", "--adapt-only");
    assert.equal(
      only.replace(/^(\S+) \S+ .*?  adapt/gm, "$1 adapt"),
      `Carried adapt: 2, oldest 17 days.\n` +
        `${short(up.plain)} adapt (since 2026-11-16) GRE-5527\n` +
        `${short(up.security)} adapt (since 2026-11-30) GRE-6000\n`,
    );
    // Once a sync merge brings them into main, nothing is carried.
    git(dir, "merge", "--quiet", "--no-edit", up.plain);
    assert.equal(run(dir, "--base", base, "--main", "main", "--adapt-only"), "Carried adapt: 0.\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check flags an adapt line whose commit is skipped or taken, else passes", () => {
  const { dir, base, up } = fixture();
  try {
    const check = () => spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--check"], { cwd: dir, encoding: "utf8" });
    const adapt = (lines) => writeFileSync(join(dir, "doc/upstream-adapt.txt"), `# comment\n${lines}`);
    adapt(`${up.plain.slice(0, 9)} 2026-11-16 GRE-5527 port by hand\n${up.skipped} 2026-11-16 GRE-5527 later skipped\n`);
    let r = check();
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stdout, `in adapt and skipped/taken: ${up.skipped}\n`);
    const full = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main"], { cwd: dir, encoding: "utf8" });
    assert.match(full.stderr, new RegExp(`^warning: in adapt and skipped/taken: ${up.skipped}$`, "m"));
    // Clean, and no upstream ref needed.
    adapt(`${up.plain.slice(0, 9)} 2026-11-16 GRE-5527 port by hand\n`);
    git(dir, "update-ref", "-d", "refs/upstream/master");
    r = check();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "ok: no adapt line is skipped, taken or ported; no Upstream line lacks taken|partial; no port lacks a trailer.\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("warns 'ported but still listed' when a main subject names the adapt sha as upstream <sha>", () => {
  const { dir, base, up } = fixture();
  try {
    writeFileSync(
      join(dir, "doc/upstream-adapt.txt"),
      `# comment\n${up.plain.slice(0, 9)} 2026-11-16 GRE-5527 port by hand\n${up.security.slice(0, 9)} 2026-11-16 GRE-5527 port by hand\n`,
    );
    writeFileSync(join(dir, "ours-g"), "ours-g\n");
    git(dir, "add", "ours-g");
    // A port with the sha in the subject and no Upstream-Commit line.
    git(dir, "commit", "--quiet", "-m", `Keep pickers in view (upstream ${up.plain.slice(0, 9)}, GRE-5527)`);
    const full = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main"], { cwd: dir, encoding: "utf8" });
    assert.equal(full.status, 0, full.stderr);
    assert.match(full.stderr, new RegExp(`^warning: ported but still listed: ${up.plain.slice(0, 9)}$`, "m"));
    assert.ok(!full.stderr.includes(up.security.slice(0, 9)), full.stderr);
    const r = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--check"], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stdout, `ported but still listed: ${up.plain.slice(0, 9)}\n`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
