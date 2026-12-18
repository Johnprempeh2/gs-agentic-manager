import { describe, expect, it, vi } from "vitest";
import {
  createEmbeddedPostgresLogBuffer,
  formatEmbeddedPostgresError,
  isSharedMemoryBlockInUseFailure,
  SHARED_MEMORY_IN_USE_RETRY_DELAY_MS,
  startRetryingOnceWhenSharedMemoryInUse,
} from "./embedded-postgres-error.js";

const SHARED_MEMORY_LOG = "FATAL:  pre-existing shared memory block is still in use";

describe("startRetryingOnceWhenSharedMemoryInUse", () => {
  function harness(failures: unknown[]) {
    let logs: string[] = [];
    const start = vi.fn(async () => {
      logs = [];
      const failure = failures.shift();
      if (failure === undefined) return;
      logs.push(String(failure));
      throw new Error("Postgres exited with code 1");
    });
    const sleep = vi.fn(async () => {});
    const onRetry = vi.fn();
    const run = () => startRetryingOnceWhenSharedMemoryInUse({
      start,
      isSharedMemoryInUse: (err) => isSharedMemoryBlockInUseFailure(err, logs),
      sleep,
      onRetry,
    });
    return { start, sleep, onRetry, run };
  }

  it("waits and resolves after one retry when the first start hits the shared-memory error", async () => {
    const { start, sleep, onRetry, run } = harness([SHARED_MEMORY_LOG]);

    await expect(run()).resolves.toBeUndefined();
    expect(start).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(SHARED_MEMORY_IN_USE_RETRY_DELAY_MS);
    expect(SHARED_MEMORY_IN_USE_RETRY_DELAY_MS).toBe(5_000);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("does not retry a different start error", async () => {
    const { start, sleep, run } = harness(["FATAL:  could not create shared memory segment: Cannot allocate memory"]);

    await expect(run()).rejects.toThrow("Postgres exited with code 1");
    expect(start).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("fails when the shared-memory error happens twice in a row", async () => {
    const { start, sleep, run } = harness([SHARED_MEMORY_LOG, SHARED_MEMORY_LOG]);

    await expect(run()).rejects.toThrow("Postgres exited with code 1");
    expect(start).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("matches the error from the thrown message as well as the logs", () => {
    expect(isSharedMemoryBlockInUseFailure(new Error(SHARED_MEMORY_LOG))).toBe(true);
    expect(isSharedMemoryBlockInUseFailure(new Error("address already in use"), ["LOG: starting"])).toBe(false);
  });
});

describe("formatEmbeddedPostgresError", () => {
  it("adds a shared-memory hint when initdb logs expose the real cause", () => {
    const error = formatEmbeddedPostgresError("Postgres init script exited with code 1.", {
      fallbackMessage: "Failed to initialize embedded PostgreSQL cluster",
      recentLogs: [
        "running bootstrap script ...",
        "FATAL:  could not create shared memory segment: Cannot allocate memory",
        "DETAIL:  Failed system call was shmget(key=123, size=56, 03600).",
      ],
    });

    expect(error.message).toContain("could not allocate shared memory");
    expect(error.message).toContain("kern.sysv.shm");
    expect(error.message).toContain("could not create shared memory segment");
  });

  it("tells a Windows administrator to start GSAM as a standard user", () => {
    const error = formatEmbeddedPostgresError(new Error("Postgres exited with code 1"), {
      fallbackMessage: "Failed to start embedded PostgreSQL",
      recentLogs: [
        "Execution of PostgreSQL by a user with administrative permissions is not",
        "permitted.",
      ],
    });

    expect(error.message).toContain("start GSAM as a standard user");
  });

  it("keeps only recent non-empty log lines in the collector", () => {
    const buffer = createEmbeddedPostgresLogBuffer(2);
    buffer.append("line one\n\n");
    buffer.append("line two");
    buffer.append("line three");

    expect(buffer.getRecentLogs()).toEqual(["line two", "line three"]);
  });
});
