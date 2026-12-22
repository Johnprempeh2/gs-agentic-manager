import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  setWorktreePrepareLockWaitTimeoutForTests,
  withWorktreePrepareLock,
  WorktreePrepareLockTimeoutError,
} from "../services/worktree-prepare-lock.ts";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// GRE-9588: runs that prepare one worktree at once raced on git's index.lock.
describe("withWorktreePrepareLock", () => {
  afterEach(() => {
    setWorktreePrepareLockWaitTimeoutForTests(null);
  });

  it("runs a second prepare on the same worktree only after the first finished", async () => {
    const events: string[] = [];
    const firstGate = deferred();
    const first = withWorktreePrepareLock("/repo/.gsam/worktrees/GRE-1", async () => {
      events.push("first:start");
      await firstGate.promise;
      events.push("first:end");
      return "first";
    });
    // The same worktree spelled differently still shares one lock.
    const second = withWorktreePrepareLock("/repo/.gsam/worktrees/./GRE-1/", async () => {
      events.push("second:start");
      return "second";
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual(["first:start"]);
    firstGate.resolve();

    await expect(Promise.all([first, second])).resolves.toEqual(["first", "second"]);
    expect(events).toEqual(["first:start", "first:end", "second:start"]);
  });

  it("does not make prepares on different worktrees wait for each other", async () => {
    const events: string[] = [];
    const gate = deferred();
    const prepare = (label: string) => async () => {
      events.push(`${label}:start`);
      await gate.promise;
      events.push(`${label}:end`);
    };
    const runs = Promise.all([
      withWorktreePrepareLock("/repo/.gsam/worktrees/GRE-1", prepare("a")),
      withWorktreePrepareLock("/repo/.gsam/worktrees/GRE-2", prepare("b")),
    ]);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual(["a:start", "b:start"]);
    gate.resolve();
    await runs;
  });

  it("releases the lock when a prepare fails", async () => {
    await expect(
      withWorktreePrepareLock("/repo/.gsam/worktrees/GRE-1", async () => {
        throw new Error("git worktree add failed");
      }),
    ).rejects.toThrow("git worktree add failed");
    await expect(withWorktreePrepareLock("/repo/.gsam/worktrees/GRE-1", async () => "next")).resolves.toBe("next");
  });

  it("fails a waiter past the time limit with a message that names the worktree", async () => {
    setWorktreePrepareLockWaitTimeoutForTests(30);
    const worktreePath = "/repo/.gsam/worktrees/GRE-1";
    const holderGate = deferred();
    const holder = withWorktreePrepareLock(worktreePath, () => holderGate.promise);
    let waiterRan = false;

    const error = await withWorktreePrepareLock(worktreePath, async () => {
      waiterRan = true;
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WorktreePrepareLockTimeoutError);
    expect((error as Error).message).toContain(`git worktree at "${path.resolve(worktreePath)}"`);
    expect((error as Error).message).toContain("another run to finish preparing");
    expect(waiterRan).toBe(false);

    // The timed-out waiter gave up its place: a later waiter still follows the
    // original holder and runs as soon as it releases.
    setWorktreePrepareLockWaitTimeoutForTests(null);
    const events: string[] = [];
    const later = withWorktreePrepareLock(worktreePath, async () => {
      events.push("later");
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual([]);
    holderGate.resolve();
    await Promise.all([holder, later]);
    expect(events).toEqual(["later"]);
  });
});
