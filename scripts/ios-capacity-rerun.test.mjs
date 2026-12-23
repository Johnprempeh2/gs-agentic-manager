// Tests for scripts/ios-capacity-rerun.mjs (GRE-9674, GRE-9688). The annotation
// texts are copied from runs 51263963875 and 51303985410 (main, 23 Dec 2026) and
// a real xcodebuild failure.
import assert from "node:assert/strict";
import test from "node:test";
import { decideRerun, MAX_ATTEMPTS } from "./ios-capacity-rerun.mjs";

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

test("second attempt lost its Mac again: rerun after a longer wait (run 51303985410)", () => {
  const first = decideRerun({ attempt: 1, jobs: [job("Build and test (iPhone simulator)", "cancelled", [CAPACITY])] });
  const second = decideRerun({ attempt: 2, jobs: [job("Build and test (iPhone simulator)", "cancelled", [CAPACITY])] });
  assert.equal(second.rerun, true);
  assert.ok(second.waitMinutes > first.waitMinutes);
});

test("third attempt lost its Mac: rerun a last time", () => {
  const decision = decideRerun({ attempt: 3, jobs: [job("Build and test (iPhone simulator)", "cancelled", [CAPACITY])] });
  assert.equal(decision.rerun, true);
  assert.equal(MAX_ATTEMPTS, 4);
});

test("fourth attempt lost its Mac: stays red", () => {
  const decision = decideRerun({ attempt: 4, jobs: [job("Build and test (iPhone simulator)", "cancelled", [CAPACITY])] });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /already rerun 3 times/);
});

test("a real failure on a rerun attempt is not rerun", () => {
  const decision = decideRerun({
    attempt: 2,
    jobs: [job("Build and test (iPhone simulator)", "failure", ["Process completed with exit code 65."])],
  });
  assert.equal(decision.rerun, false);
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
