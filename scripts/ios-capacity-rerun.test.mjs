// Tests for scripts/ios-capacity-rerun.mjs (GRE-9674, GRE-9688, GRE-9719, GRE-9825). The
// annotation texts are copied from runs 51263963875 and 51303985410 (main, 23 Dec 2026),
// Release assets runs 51281471149, 51524842577 and 51601046920, and a real xcodebuild failure.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { decideRerun, MAIN_MAX_ATTEMPTS, MAX_ATTEMPTS } from "./ios-capacity-rerun.mjs";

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

test("fourth attempt on a branch lost its Mac: stays red", () => {
  const decision = decideRerun({ attempt: 4, jobs: [job("Build and test (iPhone simulator)", "cancelled", [CAPACITY])] });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /already rerun 3 times/);
});

test("fourth attempt on main lost its Mac: one more rerun after the longest wait (run 51353537468)", () => {
  const third = decideRerun({ attempt: 3, mainPush: true, jobs: [job("Build and test (iPhone simulator)", "cancelled", [CAPACITY])] });
  const fourth = decideRerun({
    attempt: 4,
    mainPush: true,
    jobs: [
      job("Build and test (iPhone simulator)", "cancelled", [CAPACITY]),
      job("Release build for a device (unsigned)", "skipped"),
      job("Screenshots (light and dark)", "skipped"),
    ],
  });
  assert.equal(fourth.rerun, true);
  assert.ok(fourth.waitMinutes > third.waitMinutes);
});

test("fourth attempt on main, tests passed, only screenshots lost their Mac: rerun (run 51365111043)", () => {
  const decision = decideRerun({
    attempt: 4,
    mainPush: true,
    jobs: [
      job("Build and test (iPhone simulator)", "success"),
      job("Release build for a device (unsigned)", "success"),
      job("Screenshots (light and dark)", "cancelled", [CAPACITY]),
    ],
  });
  assert.equal(decision.rerun, true);
});

test("the check is the annotation, not the job name: screenshots with a real failure on main stay red", () => {
  const decision = decideRerun({
    attempt: 4,
    mainPush: true,
    jobs: [
      job("Build and test (iPhone simulator)", "success"),
      job("Release build for a device (unsigned)", "success"),
      job("Screenshots (light and dark)", "failure", ["Process completed with exit code 70."]),
    ],
  });
  assert.equal(decision.rerun, false);
});

test("fifth attempt on main lost its Mac: stays red", () => {
  const decision = decideRerun({ attempt: 5, mainPush: true, jobs: [job("Build and test (iPhone simulator)", "cancelled", [CAPACITY])] });
  assert.equal(decision.rerun, false);
  assert.equal(MAIN_MAX_ATTEMPTS, 5);
  assert.match(decision.reason, /already rerun 4 times/);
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

test("the rerun workflow listens to iOS and Release assets runs (GRE-9825)", () => {
  const workflow = readFileSync(new URL("../.github/workflows/ios-capacity-rerun.yml", import.meta.url), "utf8");
  const listed = workflow.match(/^\s*workflows:\s*\[(.*)\]\s*$/m)?.[1].split(",").map((name) => name.trim());
  assert.deepEqual(listed, ["iOS", "Release assets"]);
  const release = readFileSync(new URL("../.github/workflows/release-assets.yml", import.meta.url), "utf8");
  assert.match(release, /^name: Release assets$/m);
});

test("live tag, the 3 Mac jobs lost their Mac, publish skipped: rerun (run 51281471149)", () => {
  const decision = decideRerun({
    attempt: 1,
    jobs: [
      job("Runner (paperclip-runnerd-windows-x64.exe)", "success"),
      job("Runner (paperclip-runnerd-macos-x64)", "cancelled", [CAPACITY]),
      job("Runner (paperclip-runnerd-macos-arm64)", "cancelled", [CAPACITY]),
      job("Mac installer (GSAM-Installer.dmg)", "cancelled", [CAPACITY]),
      job("Windows installer (GSAM-Setup.exe)", "success"),
      job("Publish to the release", "skipped"),
    ],
  });
  assert.equal(decision.rerun, true);
});

test("live tag, the Mac installer built but 2 runners lost their Mac: rerun (run 51524842577)", () => {
  const decision = decideRerun({
    attempt: 1,
    jobs: [
      job("Mac installer (GSAM-Installer.dmg)", "success"),
      job("Runner (paperclip-runnerd-macos-x64)", "cancelled", [CAPACITY]),
      job("Runner (paperclip-runnerd-macos-arm64)", "cancelled", [CAPACITY]),
      job("Publish to the release", "skipped"),
    ],
  });
  assert.equal(decision.rerun, true);
});

test("live tag, a Mac build really failed: stays red", () => {
  const decision = decideRerun({
    attempt: 1,
    jobs: [
      job("Runner (paperclip-runnerd-macos-arm64)", "failure", ["Process completed with exit code 101."]),
      job("Mac installer (GSAM-Installer.dmg)", "cancelled", [CAPACITY]),
      job("Publish to the release", "skipped"),
    ],
  });
  assert.equal(decision.rerun, false);
});
