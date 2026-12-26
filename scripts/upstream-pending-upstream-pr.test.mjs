// Tests for scripts/upstream-pending.sh: ports matched by upstream PR number.
// Fixtures in upstream-pending.fixture.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { SCRIPT, BASE_ENV, git, fixture, run, mergeUpstreamPrs } from "./upstream-pending.fixture.mjs";

test("counts an Upstream-PR line or a #<PR> taken-file row against the upstream commit ending in (#<PR>)", () => {
  const { dir, base } = fixture();
  try {
    const short = (sha) => sha.slice(0, 7);
    const { fromBody, fromFile } = mergeUpstreamPrs(dir);
    let out = run(dir, "--base", base, "--main", "main");
    assert.match(out, /Upstream commits: 9\. Pending: 4\. Partial: 1\./);
    assert.ok(out.includes(short(fromBody)) && out.includes(short(fromFile)), out);
    writeFileSync(join(dir, "ours-h"), "ours-h\n");
    git(dir, "add", "ours-h");
    git(dir, "commit", "--quiet", "-m", "Security sync: redact tokens\n\nUpstream-PR: #30 taken\nCo-Authored-By: x <x@example.com>");
    writeFileSync(join(dir, "doc/upstream-taken.txt"), `# comment\n#31 partial abc1234 PR #31: only the log part\n`, { flag: "a" });
    out = run(dir, "--base", base, "--main", "main");
    assert.match(out, /Upstream commits: 9\. Pending: 2\. Partial: 2\./);
    const pendingPart = out.slice(out.indexOf("## ")).split("## Partial")[0];
    assert.ok(!pendingPart.includes(short(fromBody)) && !pendingPart.includes(short(fromFile)), out);
    assert.match(out.split("## Partial")[1], new RegExp(`\\n${short(fromFile)} `));
    assert.ok(!out.includes(short(fromBody)), out);
    assert.equal(run(dir, "--base", base, "--main", "main", "--count").trim(), "2");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check warns on an Upstream-Commit or Upstream-PR line with no taken|partial word until the taken file covers it", () => {
  const { dir, base, up } = fixture();
  try {
    const check = () => spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--check"], { cwd: dir, encoding: "utf8" });
    writeFileSync(join(dir, "ours-h"), "ours-h\n");
    git(dir, "add", "ours-h");
    git(dir, "commit", "--quiet", "-m", `Security sync: port\n\nUpstream-Commit: ${up.security.slice(0, 10)}\nUpstream-Commit: ${up.plain.slice(0, 9)} adapted\nUpstream-PR: #40`);
    const ours = git(dir, "rev-parse", "--short=10", "HEAD");
    const r = check();
    assert.equal(r.status, 1, r.stderr);
    assert.equal(
      r.stdout,
      [
        `no taken|partial word: ${git(dir, "rev-parse", "--short", "HEAD")} Upstream-Commit: ${up.security.slice(0, 10)}`,
        `no taken|partial word: ${git(dir, "rev-parse", "--short", "HEAD")} Upstream-Commit: ${up.plain.slice(0, 9)} adapted`,
        `no taken|partial word: ${git(dir, "rev-parse", "--short", "HEAD")} Upstream-PR: #40`,
        "",
      ].join("\n"),
    );
    const full = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main"], { cwd: dir, encoding: "utf8" });
    assert.equal(full.status, 2, full.stderr);
    assert.match(full.stderr, /^warning: no taken\|partial word: \S+ Upstream-PR: #40$/m);
    // The bare lines do not count: both commits are still pending.
    assert.match(full.stdout, /Pending: 2\./);
    // A taken-file row naming our commit covers its lines; no history rewrite.
    writeFileSync(join(dir, "doc/upstream-taken.txt"), `#40 taken ${ours} PR #40: port\n`, { flag: "a" });
    const ok = check();
    assert.equal(ok.status, 0, ok.stdout);
    assert.match(ok.stdout, /^ok: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check-range fails on a bare Upstream line in the range only; correct or no trailers pass", () => {
  const { dir, up } = fixture();
  try {
    const checkRange = (range) => spawnSync("bash", [SCRIPT, "--check-range", range], { cwd: dir, encoding: "utf8" });
    const commit = (name, msg) => {
      writeFileSync(join(dir, name), `${name}\n`);
      git(dir, "add", name);
      git(dir, "commit", "--quiet", "-m", msg);
      return git(dir, "rev-parse", "--short", "HEAD");
    };
    // A bare line already on main is outside the range and does not count.
    commit("old-bare", "port: old\n\nUpstream-PR: #41");
    const start = git(dir, "rev-parse", "HEAD");
    commit("plain", "fix: no upstream line");
    commit("good", `port: right\n\nUpstream-Commit: ${up.plain.slice(0, 10)} taken\nUpstream-PR: #42 partial`);
    const ok = checkRange(`${start}..HEAD`);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /^ok: /);
    const bad = commit("bad", `port: wrong\n\nUpstream-PR: #43\nUpstream-Commit: ${up.security.slice(0, 10)} adapted`);
    const r = checkRange(`${start}..HEAD`);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(
      r.stdout,
      [
        `no taken|partial word: ${bad} Upstream-PR: #43`,
        `no taken|partial word: ${bad} Upstream-Commit: ${up.security.slice(0, 10)} adapted`,
        "",
      ].join("\n"),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check-range fails on an Upstream-Commit sha that is not on upstream master; skipped with no upstream ref", () => {
  const { dir, up } = fixture();
  try {
    const checkRange = (range) => spawnSync("bash", [SCRIPT, "--check-range", range], { cwd: dir, encoding: "utf8" });
    const commit = (name, msg) => {
      writeFileSync(join(dir, name), `${name}\n`);
      git(dir, "add", name);
      git(dir, "commit", "--quiet", "-m", msg);
      return git(dir, "rev-parse", "--short", "HEAD");
    };
    // The head of an open upstream PR: a commit off upstream master.
    git(dir, "checkout", "--quiet", "-b", "pr-head", "upstream");
    commit("pr", "fix: open upstream PR (#44)");
    const prSha = git(dir, "rev-parse", "HEAD").slice(0, 10);
    git(dir, "checkout", "--quiet", "main");
    const start = git(dir, "rev-parse", "HEAD");
    commit("on-master", `port: right\n\nUpstream-Commit: ${up.plain.slice(0, 10)} taken`);
    const ok = checkRange(`${start}..HEAD`);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /^ok: /);
    const bad = commit("off-master", `port: open PR\n\nUpstream-Commit: ${prSha} taken\nUpstream-PR: #44 taken`);
    const r = checkRange(`${start}..HEAD`);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stdout, `not on upstream master: ${bad} ${prSha}\n`);
    assert.match(r.stderr, /Upstream-PR: #<PR> taken\|partial/);
    // No upstream ref: the same range passes, as before.
    git(dir, "update-ref", "-d", "refs/upstream/master");
    const none = checkRange(`${start}..HEAD`);
    assert.equal(none.status, 0, none.stdout + none.stderr);
    assert.match(none.stdout, /^ok: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check lists a port that names an upstream PR URL with no Upstream line until the taken file covers it", () => {
  const { dir, base } = fixture();
  try {
    const check = () => spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--check"], { cwd: dir, encoding: "utf8" });
    const commit = (file, message) => {
      writeFileSync(join(dir, file), `${file}\n`);
      git(dir, "add", file);
      git(dir, "commit", "--quiet", "-m", message);
      return git(dir, "rev-parse", "HEAD");
    };
    const bare = commit("ours-u", "fix: port upstream #50\n\nUpstream: https://github.com/paperclipai/paperclip/pull/50\nRefs GRE-1");
    commit("ours-v", "fix: port upstream #51\n\nUpstream: https://github.com/paperclipai/paperclip/pull/51\nUpstream-PR: #51 partial");
    // A cherry-picked upstream message that links other PRs in prose.
    commit("ours-w", "fix: upstream change (#52)\n\nSee [#53](https://github.com/paperclipai/paperclip/pull/53) for the rest.");
    const r = check();
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stdout, `port with no trailer: ${git(dir, "rev-parse", "--short", bare)} #50\n`);
    writeFileSync(join(dir, "doc/upstream-taken.txt"), `#50 partial ${bare.slice(0, 10)} PR #50: port\n`, { flag: "a" });
    const ok = check();
    assert.equal(ok.status, 0, ok.stdout);
    assert.match(ok.stdout, /^ok: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a trailer warning makes every run but --adapt-only exit 2; a clean fixture exits 0", () => {
  const { dir, base } = fixture();
  try {
    const exit = (...args) => spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", ...args], { cwd: dir, encoding: "utf8", env: BASE_ENV });
    for (const args of [[], ["--count"], ["--adapt-only"]]) assert.equal(exit(...args).status, 0, `clean ${args}`);
    writeFileSync(join(dir, "ours-u"), "ours-u\n");
    git(dir, "add", "ours-u");
    git(dir, "commit", "--quiet", "-m", "fix: port upstream #50\n\nUpstream: https://github.com/paperclipai/paperclip/pull/50");
    // --adapt-only does not read the trailers (GRE-10055).
    assert.equal(exit("--adapt-only").status, 0);
    for (const args of [[], ["--count"]]) {
      const r = exit(...args);
      assert.equal(r.status, 2, `warned ${args}`);
      assert.match(r.stderr, /^warning: port with no trailer: \S+ #50$/m);
      assert.ok(r.stdout.length > 0, `output still printed for ${args}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
