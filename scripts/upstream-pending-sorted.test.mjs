// Tests for scripts/upstream-pending.sh: --revisit, --sorted and --not-live.
// Fixtures in upstream-pending.fixture.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { SCRIPT, git, fixture, BASE_ENV, run, fixtureWithSkipDependent } from "./upstream-pending.fixture.mjs";

test("--revisit lists the revisit skip lines and the pending commits that share their files", () => {
  const { dir, base, up } = fixtureWithSkipDependent();
  try {
    const skipShort = up.skipped.slice(0, 9);
    writeFileSync(
      join(dir, "doc/upstream-skipped.txt"),
      `# comment\n${skipShort} upstream release notes (revisit if later fixes depend on it)\n` +
        `${up.security.slice(0, 9)} grants we do not have\n`,
    );
    git(dir, "add", "doc");
    git(dir, "commit", "--quiet", "-m", "docs: skip list");
    const out = run(dir, "--base", base, "--main", "main", "--revisit");
    assert.equal(
      out.replace(/^(  \S+) \S+ /gm, "$1 "),
      `## Revisit (1)\n${skipShort} upstream release notes (revisit if later fixes depend on it)\n` +
        `  ${up.dependent.slice(0, 7)} fix: correct the release notes (#11)  [shares: c]\n`,
    );
    // A revisit line whose files no pending commit touches says so.
    git(dir, "merge", "--quiet", "--no-edit", up.dependent);
    assert.match(run(dir, "--base", base, "--main", "main", "--revisit"), /^  no pending commit touches its files$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--sorted marks sorted commits, counts unsorted ones and warns on a malformed line", () => {
  const { dir, base, up } = fixture();
  try {
    const short = (sha) => sha.slice(0, 7);
    const file = join(dir, "sort.txt");
    writeFileSync(
      file,
      `# upstream-sort\n${up.plain.slice(0, 9)} 2026-12-02 skip ui we replaced\n` +
        `${up.plain.slice(0, 9)} 2026-12-03 take keep pickers in view\n` +
        `${up.security.slice(0, 9)} 2026-12-03 maybe not a verdict\n`,
    );
    const plainOut = run(dir, "--base", base, "--main", "main");
    const r = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--sorted", file], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /sort\.txt:4 is not '<sha> <YYYY-MM-DD> take\|adapt\|skip <reason>'/);
    assert.match(r.stdout, /^Unsorted: 1\.$/m);
    assert.match(r.stdout, new RegExp(`^${short(up.plain)} .*\\(#7\\)  \\[sorted: take 2026-12-03 keep pickers in view\\]$`, "m"));
    assert.match(r.stdout, new RegExp(`^${short(up.security)} .*\\(#6\\)$`, "m"), "malformed line leaves the commit unsorted");
    // Without the flag the output is unchanged.
    assert.equal(r.stdout.replace(/^Unsorted: 1\.\n/m, "").replace(/  \[sorted: [^\]]*\]/g, ""), plainOut);
    assert.ok(!plainOut.includes("Unsorted") && !plainOut.includes("[sorted:"), plainOut);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--sorted counts commits at or before a sorted-through line as sorted; a verdict line wins", () => {
  const { dir, base, up } = fixture();
  try {
    const short = (sha) => git(dir, "rev-parse", "--short", sha);
    const sortedRun = (text) => {
      const file = join(dir, "sort.txt");
      writeFileSync(file, text);
      const r = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--sorted", file], { cwd: dir, encoding: "utf8", env: BASE_ENV });
      assert.equal(r.status, 0, r.stderr);
      return r;
    };
    // Without the line, both pending commits are unsorted.
    const without = sortedRun("# upstream-sort\n");
    assert.match(without.stdout, /^Unsorted: 2\.$/m);
    assert.ok(!without.stdout.includes("Sorted through") && !without.stdout.includes("[sorted:"), without.stdout);

    // up.security is at the baseline; up.plain comes after it.
    const through = `sorted-through ${up.security.slice(0, 9)} 2026-12-01 GRE-82 daily notes before this file\n`;
    const withLine = sortedRun(`# upstream-sort\n${through}`);
    assert.match(withLine.stdout, /^Unsorted: 1\.$/m);
    assert.match(withLine.stdout, new RegExp(`^Sorted through: ${short(up.security)} \\(2026-12-01, GRE-82\\)\\.$`, "m"));
    assert.match(withLine.stdout, new RegExp(`^${short(up.security)} .*\\(#6\\)  \\[sorted: through ${short(up.security)} 2026-12-01 GRE-82\\]$`, "m"));
    assert.match(withLine.stdout, new RegExp(`^${short(up.plain)} .*\\(#7\\)$`, "m"), "a commit after the baseline stays unsorted");
    assert.equal(withLine.stderr, "");

    // A verdict line for a baseline commit wins over the baseline mark.
    const both = sortedRun(`${through}${up.security.slice(0, 9)} 2026-12-08 take taken in sync PR #9\n`);
    assert.match(both.stdout, /^Unsorted: 1\.$/m);
    assert.match(both.stdout, new RegExp(`^${short(up.security)} .*\\(#6\\)  \\[sorted: take 2026-12-08 taken in sync PR #9\\]$`, "m"));

    // A malformed baseline line warns and counts nothing.
    const bad = sortedRun(`sorted-through ${up.security.slice(0, 9)} 1 Dec GRE-82\n`);
    assert.match(bad.stderr, /sort\.txt:1 is not 'sorted-through <sha> <YYYY-MM-DD> <task> \[note\]'/);
    assert.match(bad.stdout, /^Unsorted: 2\.$/m);
    assert.ok(!bad.stdout.includes("Sorted through"), bad.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--not-live lists merged security syncs the newest live tag lacks; no tag gives a clear line", () => {
  const { dir, base } = fixture();
  try {
    const merge = (n, title) => {
      git(dir, "checkout", "--quiet", "-b", `pr-${n}`, "main");
      writeFileSync(join(dir, `pr-${n}`), "x\n");
      git(dir, "add", `pr-${n}`);
      git(dir, "commit", "--quiet", "-m", title);
      git(dir, "checkout", "--quiet", "main");
      git(dir, "merge", "--quiet", "--no-ff", `pr-${n}`, "-m", `Merge pull request #${n} from x/pr-${n}\n\n${title}`);
      return Number(git(dir, "log", "-1", "--format=%ct"));
    };
    // Hours count from the merge time to --now (GIT_COMMITTER_DATE is not
    // honoured by every git wrapper, so the merge keeps its real time).
    const args = (now = 0) => ["--not-live", "--base", base, "--main", "main", "--now", String(now)];
    const when = (ct) => {
      const d = new Date(ct * 1000);
      const p2 = (n) => String(n).padStart(2, "0");
      const mon = d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
      return `${d.getUTCDate()} ${mon} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())} UTC`;
    };

    assert.equal(run(dir, ...args()), "Security not live: unknown, no live-* tag here (fetch tags: git fetch origin --tags).\n");

    merge(1300, "Security sync: older fix (upstream abc1234)");
    git(dir, "tag", "live-2026-12-04.1");
    assert.equal(run(dir, ...args()), "Security not live: 0\n");

    merge(1305, "Plain sync");
    git(dir, "tag", "-a", "-m", "live", "live-2026-12-05.1");
    const ct = merge(1306, "Security sync: upstream #23621 low-trust quarantine (GRE-7322)");
    merge(1307, "Not a security change");
    const before = git(dir, "show-ref");
    assert.equal(run(dir, ...args(ct + 20 * 3600 + 59)), `Security not live: #1306 (merged ${when(ct)}, 20 h)\n`);
    assert.equal(git(dir, "show-ref"), before, "read-only");

    // A newer tag that contains it clears the line; .10 sorts after .9.
    git(dir, "tag", "live-2026-12-05.9", "pr-1305");
    git(dir, "tag", "live-2026-12-05.10", "main");
    assert.equal(run(dir, ...args()), "Security not live: 0\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
