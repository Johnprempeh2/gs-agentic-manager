// Tests for scripts/greatstone-release-note.sh. The repository is a fake in a
// temp folder; curl and gh are fakes on PATH that log each call, so the test
// can check that the script only reads.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const SCRIPT = new URL("./greatstone-release-note.sh", import.meta.url).pathname;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const ISSUES = {
  "GRE-55": "Problem.\n\n**Done when** (added by Everest):\n- Focus mode shows one card.\n- [ ] Works at phone width.\n\n**Risk** low.\n- not an item",
  "GRE-49": "Some text.\nDone when: one release card per day.\n",
  "GRE-60": "No acceptance section here.",
};

// Pull request bodies that the fake gh returns for `gh pr view <n> --json body`.
const BODIES = {
  41: "## Summary\nFix.\n\n## Test plan\n- [x] `pnpm test`\n- open the board\n\n## Risks\n- none",
  46: "## What Changed\n- a\n\n## Verification\n\n- `npx vitest run src/chat` (3 pass)\n- tsc: no new errors\n\n## Risks\n- none",
  47: "## Summary\nNo plan here.\n- just a list\n\n## Latest notes\n- not a test plan",
  49: "## Summary\nx\n\n## Tests\n- `pnpm test:run` passes",
  48: "Intro.\n\n**Test plan**\nOpen Messages on a phone.\nSend a message.\n",
};

// main: live tag, a merged PR with an id, one without, a squash merge whose
// branch only gh knows, a direct commit, and a PR whose issue cannot be read.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "gs-release-note-"));
  const repo = join(dir, "repo");
  const bin = join(dir, "bin");
  const log = join(dir, "calls.log");
  execFileSync("mkdir", ["-p", repo, bin]);
  git(repo, "init", "--quiet", "-b", "main");
  git(repo, "config", "user.email", "t@example.com");
  git(repo, "config", "user.name", "t");
  git(repo, "config", "commit.gpgsign", "false");
  git(repo, "config", "tag.gpgsign", "false");
  let n = 0;
  const commit = (message, file = `f${++n}`) => {
    execFileSync("mkdir", ["-p", join(repo, file, "..")]);
    writeFileSync(join(repo, file), "x\n");
    git(repo, "add", ".");
    git(repo, "commit", "--quiet", "-m", message);
  };
  const mergePr = (pr, branch, title, file) => {
    // -B: one branch can carry more than one pull request.
    git(repo, "checkout", "--quiet", "-B", branch);
    commit("work", file);
    git(repo, "checkout", "--quiet", "main");
    git(repo, "merge", "--quiet", "--no-ff", branch, "-m", `Merge pull request #${pr} from owner/${branch}`, "-m", title);
  };
  commit("start");
  git(repo, "tag", "live-2026-09-01.1");
  mergePr(40, "GRE-55-focus", "feat(ui): Decisions: Focus mode");
  mergePr(41, "fix/no-ticket", "fix: something with no issue");
  commit("docs: one release card per day (#42)");
  commit("chore: direct push");
  mergePr(43, "GRE-60-liveness", "fix(liveness): flag a blocked issue (GRE-60)");
  mergePr(44, "GRE-77-missing", "feat: issue the app does not know (GRE-77)");

  writeFileSync(join(dir, "issues.json"), JSON.stringify(ISSUES));
  writeFileSync(join(dir, "bodies.json"), JSON.stringify(BODIES));
  const fake = (name, body) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\nprintf '%s\\n' "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  fake("curl", `url="\${@: -1}"; id="\${url##*/}"
desc="$(jq -r --arg id "$id" '.[$id] // empty' "${join(dir, "issues.json")}")"
[ -n "$desc" ] || exit 22
jq -n --arg d "$desc" '{description: $d}'`);
  fake("gh", `[ "$1 $2" = "pr view" ] || exit 1
case "$*" in
  *"--json body"*) jq -r --arg n "$3" '.[$n] // ""' "${join(dir, "bodies.json")}" ;;
  *) [ "$3" = 42 ] && echo GRE-49-release-card ;;
esac`);
  return { dir, repo, bin, log, mergePr };
}

function run(fx, args, env = {}) {
  return spawnSync("bash", [SCRIPT, ...args], {
    cwd: fx.repo,
    encoding: "utf8",
    // BASH_ENV off: an agent run's BASH_ENV puts its own gh ahead of the fakes.
    env: { ...process.env, BASH_ENV: "", PATH: `${fx.bin}:${process.env.PATH}`, GSAM_API_URL: "http://app.test/api", GSAM_API_KEY: "k", ...env },
  });
}

test("one line per merge, GRE id and Done when, flags missing ids", () => {
  const fx = fixture();
  try {
    const refsBefore = git(fx.repo, "for-each-ref");
    const headBefore = git(fx.repo, "rev-parse", "HEAD");
    const r = run(fx, ["live-2026-09-01.1", "main"]);
    assert.equal(r.status, 1, r.stderr); // GRE-8452: broken on purpose, reverted next commit
    const lines = r.stdout.trimEnd().split("\n");
    assert.deepEqual(lines, [
      "Other merges:",
      "- #40 GRE-55 feat(ui): Decisions: Focus mode — Done when: Focus mode shows one card.; Works at phone width.",
      "- #42 GRE-49 docs: one release card per day — Done when: one release card per day.",
      `- commit ${lines[3].split(" ")[2]} NO PR chore: direct push`,
      "- #43 GRE-60 fix(liveness): flag a blocked issue (GRE-60) — Done when: (no Done when in issue)",
      "- #44 GRE-77 feat: issue the app does not know (GRE-77) — Done when: (issue not read)",
      "",
      "Direct from John's sessions:",
      "- branch fix/no-ticket:",
      "  - #41 NO GRE ID fix: something with no issue (branch: fix/no-ticket) — What to check: `pnpm test`; open the board",
      "6 merged since live-2026-09-01.1 (to main); 2 flagged.",
    ]);

    // Read-only: no ref moved, curl only GETs, gh only views.
    assert.equal(git(fx.repo, "for-each-ref"), refsBefore);
    assert.equal(git(fx.repo, "rev-parse", "HEAD"), headBefore);
    const calls = readFileSync(fx.log, "utf8").trim().split("\n");
    for (const c of calls.filter((c) => c.startsWith("curl "))) {
      assert.doesNotMatch(c, /\s(-X|--request|-d|--data\S*|-F|--form|-T|--upload-file)\s/, c);
      assert.match(c, /http:\/\/app\.test\/api\/issues\/GRE-\d+$/);
    }
    for (const c of calls.filter((c) => c.startsWith("gh "))) assert.match(c, /^gh pr view \d+ /);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test("a merge with a migration is listed first under Big changes", () => {
  const fx = fixture();
  try {
    fx.mergePr(45, "GRE-56-marker", "feat(db): test client marker", "packages/db/src/migrations/0434_test_client_marker.sql");
    const r = run(fx, ["live-2026-09-01.1", "main", "--no-app", "--no-gh"]);
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.trimEnd().split("\n");
    assert.deepEqual(lines.slice(0, 4), [
      "Big changes:",
      "- #45 BIG: migrations GRE-56 feat(db): test client marker — Done when: (app not read)",
      "",
      "Other merges:",
    ]);
    assert.equal(lines.filter((l) => l.startsWith("- ")).length, 7);
    assert.equal(lines.filter((l) => l.includes("BIG:")).length, 1);
    assert.equal(lines.at(-1), "7 merged since live-2026-09-01.1 (to main); 3 flagged.");
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test("PRs with no GRE id are listed by branch with a What to check line", () => {
  const fx = fixture();
  try {
    fx.mergePr(46, "claude/project-thread-abc", "Chat: steady scroll on phones");
    fx.mergePr(47, "claude/other-xyz", "Docs: tidy");
    fx.mergePr(48, "claude/project-thread-abc", "Chat: send button size");
    fx.mergePr(49, "claude/other-xyz", "Calls: silent mode");
    const r = run(fx, ["live-2026-09-01.1", "main", "--no-app"]);
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout.trimEnd();
    const section = out.slice(out.indexOf("Direct from John's sessions:")).split("\n");
    assert.deepEqual(section, [
      "Direct from John's sessions:",
      "- branch fix/no-ticket:",
      "  - #41 NO GRE ID fix: something with no issue (branch: fix/no-ticket) — What to check: `pnpm test`; open the board",
      "- branch claude/project-thread-abc:",
      "  - #46 NO GRE ID Chat: steady scroll on phones (branch: claude/project-thread-abc) — What to check: `npx vitest run src/chat` (3 pass); tsc: no new errors",
      "  - #48 NO GRE ID Chat: send button size (branch: claude/project-thread-abc) — What to check: Open Messages on a phone. Send a message.",
      "- branch claude/other-xyz:",
      "  - #47 NO GRE ID Docs: tidy (branch: claude/other-xyz) — What to check: no test plan in the PR",
      "  - #49 NO GRE ID Calls: silent mode (branch: claude/other-xyz) — What to check: `pnpm test:run` passes",
      "10 merged since live-2026-09-01.1 (to main); 6 flagged.",
    ]);
    // GRE merges stay under their own heading, above the new section.
    assert.match(out, /^Other merges:\n- #40 GRE-55 /);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test("a range with only GRE PRs has no Direct section and no headings", () => {
  const fx = fixture();
  try {
    git(fx.repo, "tag", "live-2026-09-02.1");
    fx.mergePr(45, "GRE-61-only", "feat: only GRE work");
    const r = run(fx, ["live-2026-09-02.1", "main", "--no-app"]);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /Direct from|Other merges|branch /);
    assert.deepEqual(r.stdout.trimEnd().split("\n"), [
      "- #45 GRE-61 feat: only GRE work — Done when: (app not read)",
      "1 merged since live-2026-09-02.1 (to main); 0 flagged.",
    ]);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test("--no-app --no-gh calls neither curl nor gh", () => {
  const fx = fixture();
  try {
    const r = run(fx, ["live-2026-09-01.1", "main", "--no-app", "--no-gh"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^- #40 GRE-55 .* — Done when: \(app not read\)$/m);
    assert.match(r.stdout, /^  - #42 NO GRE ID docs: one release card per day \(branch: unknown\) — What to check: \(PR not read\)$/m);
    assert.equal(existsSync(fx.log), false);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test("bad arguments exit 2", () => {
  const fx = fixture();
  try {
    assert.equal(run(fx, []).status, 2);
    assert.equal(run(fx, ["no-such-tag", "main"]).status, 2);
    assert.equal(run(fx, ["live-2026-09-01.1", "main", "--push"]).status, 2);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});
