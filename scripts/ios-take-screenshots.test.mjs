// Tests for ios/scripts/take-screenshots.sh (GRE-10607, register row 841) with a fake
// xcrun and sleep on PATH. The lost-screen text is copied from run 53166504565 (main, 1 Jan 2027).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../ios/scripts/take-screenshots.sh", import.meta.url));
const LOST_SCREEN = `An error was encountered processing the command (domain=NSPOSIXErrorDomain, code=60):
The operation couldn’t be completed. Timeout waiting for screen surfaces
Timeout waiting for screen surfaces`;
const SCREENS = 24;

// Logs each call. A call whose arguments contain FAIL_MATCH fails the first FAIL_TIMES times.
const FAKE_XCRUN = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/calls"
if [[ -n "$FAIL_MATCH" && "$*" == *"$FAIL_MATCH"* ]]; then
  echo x >> "$FAKE_DIR/failures"
  if [ "$(wc -l < "$FAKE_DIR/failures")" -le "$FAIL_TIMES" ]; then
    echo "$FAIL_TEXT" >&2
    exit "$FAIL_STATUS"
  fi
fi
exit 0
`;

function run({ match = "", times = 0, text = "", status = 1 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ios-screenshots-"));
  try {
    writeFileSync(join(dir, "xcrun"), FAKE_XCRUN, { mode: 0o755 });
    writeFileSync(join(dir, "sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const result = spawnSync("bash", [SCRIPT, "UDID", "GSAM.app", join(dir, "out")], {
      encoding: "utf8",
      env: {
        ...process.env,
        BASH_ENV: "", // agent runs set one that puts PATH back
        PATH: `${dir}${delimiter}${process.env.PATH}`,
        FAKE_DIR: dir,
        FAIL_MATCH: match,
        FAIL_TIMES: String(times),
        FAIL_TEXT: text,
        FAIL_STATUS: String(status),
      },
    });
    const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n").map((call) => call.replace(`${dir}/out/`, ""));
    return { status: result.status, log: result.stdout + result.stderr, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const count = (calls, text) => calls.filter((call) => call.includes(text)).length;

test("no fault: every screen once, no restart", () => {
  const { status, log, calls } = run();
  assert.equal(status, 0, log);
  assert.equal(count(calls, " screenshot "), SCREENS);
  assert.equal(count(calls, "simctl shutdown"), 0);
  assert.doesNotMatch(log, /RETRY/);
});

test("lost screen once: restart, same screen again, job passes", () => {
  const { status, log, calls } = run({ match: "/out/team-dark.png", times: 1, text: LOST_SCREEN, status: 60 });
  assert.equal(status, 0, log);
  assert.match(log, /RETRY team-dark: the simulator lost its screen/);
  assert.match(log, /RETRY team-dark: worked/);
  const failed = calls.indexOf("simctl io UDID screenshot team-dark.png");
  assert.deepEqual(
    calls.slice(failed + 1, failed + 8).map((call) => call.replace(/ override .*/, "")),
    [
      "simctl shutdown UDID",
      "simctl boot UDID",
      "simctl bootstatus UDID -b",
      "simctl status_bar UDID",
      "simctl ui UDID appearance dark",
      "simctl launch --terminate-running-process UDID com.greatstone.gsam -GSAMDemo team",
      "simctl io UDID screenshot team-dark.png",
    ],
  );
  assert.equal(count(calls, " screenshot "), SCREENS + 1);
  assert.equal(count(calls, "simctl install"), 1);
});

test("lost screen twice: one retry, then the job fails", () => {
  const { status, log, calls } = run({ match: "/out/team-dark.png", times: 2, text: LOST_SCREEN, status: 60 });
  assert.equal(status, 60, log);
  assert.equal(count(calls, "screenshot team-dark.png"), 2);
  assert.equal(count(calls, "simctl shutdown"), 1);
  assert.equal(calls.at(-1), "simctl io UDID screenshot team-dark.png");
  assert.doesNotMatch(log, /worked/);
});

test("another screenshot error: fails at once, no retry", () => {
  const { status, log, calls } = run({ match: "/out/team-dark.png", times: 1, text: "Invalid device state", status: 149 });
  assert.equal(status, 149, log);
  assert.equal(count(calls, "screenshot team-dark.png"), 1);
  assert.equal(count(calls, "simctl shutdown"), 0);
  assert.doesNotMatch(log, /RETRY/);
});

for (const [name, match] of [["install", "simctl install"], ["launch", "-GSAMDemo team"]]) {
  test(`${name} fails, even with the lost-screen text: no retry`, () => {
    const { status, log, calls } = run({ match, times: 1, text: LOST_SCREEN, status: 60 });
    assert.equal(status, 60, log);
    assert.equal(count(calls, match), 1);
    assert.equal(count(calls, "simctl shutdown"), 0);
  });
}

test("the Screenshots job runs this script", () => {
  const workflow = readFileSync(new URL("../.github/workflows/ios.yml", import.meta.url), "utf8");
  assert.match(workflow, /bash scripts\/take-screenshots\.sh /);
});
