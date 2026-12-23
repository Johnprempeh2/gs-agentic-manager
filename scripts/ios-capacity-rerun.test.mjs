// Tests for scripts/ios-capacity-rerun.mjs (GRE-9674). The annotation texts are
// copied from run 51263963875 (main, 23 Dec 2026) and a real xcodebuild failure.
import assert from "node:assert/strict";
import test from "node:test";
import { decideRerun } from "./ios-capacity-rerun.mjs";

const CAPACITY = "The job was not acquired by Runner of type hosted even after multiple attempts";
const job = (name, conclusion, failureMessages = []) => ({ name, conclusion, failureMessages });

test("first attempt, both jobs lost their Mac: rerun", () => {
  const decision = decideRerun({
    attempt: 1,
    jobs: [
      job("Release build for a device (unsigned)", "cancelled", [CAPACITY]),
      job("Build and test (iPhone simulator)", "cancelled", [CAPACITY]),
      job("Screenshots (light and dark)", "skipped"),
    ],
  });
  assert.equal(decision.rerun, true);
});

test("tests passed, release lost its Mac: rerun", () => {
  const decision = decideRerun({
    attempt: 1,
    jobs: [job("Build and test (iPhone simulator)", "success"), job("Release build for a device (unsigned)", "cancelled", [CAPACITY])],
  });
  assert.equal(decision.rerun, true);
});

test("second attempt lost its Mac again: stays red", () => {
  const decision = decideRerun({ attempt: 2, jobs: [job("Build and test (iPhone simulator)", "cancelled", [CAPACITY])] });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /already rerun once/);
});

test("a real test failure is not rerun", () => {
  const decision = decideRerun({
    attempt: 1,
    jobs: [job("Build and test (iPhone simulator)", "failure", ["Process completed with exit code 65."]), job("Release build for a device (unsigned)", "skipped")],
  });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /Build and test/);
});

test("a real failure beside a capacity cancel is not rerun", () => {
  const decision = decideRerun({
    attempt: 1,
    jobs: [
      job("Build and test (iPhone simulator)", "failure", ["Process completed with exit code 65."]),
      job("Release build for a device (unsigned)", "cancelled", [CAPACITY]),
    ],
  });
  assert.equal(decision.rerun, false);
});

test("a cancel by a newer push or by hand is not rerun", () => {
  const byPush = decideRerun({
    attempt: 1,
    jobs: [job("Build and test (iPhone simulator)", "cancelled", ["Canceling since a higher priority waiting request for ios-42 exists"])],
  });
  const byHand = decideRerun({ attempt: 1, jobs: [job("Build and test (iPhone simulator)", "cancelled")] });
  assert.equal(byPush.rerun, false);
  assert.equal(byHand.rerun, false);
});

test("a timeout is not rerun", () => {
  const decision = decideRerun({
    attempt: 1,
    jobs: [job("Build and test (iPhone simulator)", "timed_out", ["The job has exceeded the maximum execution time of 30m0s"])],
  });
  assert.equal(decision.rerun, false);
});

test("a green run is left alone", () => {
  const decision = decideRerun({ attempt: 1, jobs: [job("Build and test (iPhone simulator)", "success")] });
  assert.equal(decision.rerun, false);
});
