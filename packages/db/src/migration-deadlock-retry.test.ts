import { describe, expect, it } from "vitest";
import { runMigrationTransaction } from "./client.js";

function deadlock(): Error {
  return Object.assign(new Error("deadlock detected"), { code: "40P01" });
}

function fakeExecutor() {
  const statements: string[] = [];
  return {
    statements,
    sql: { unsafe: async (statement: string) => { statements.push(statement); return []; } },
  };
}

describe("runMigrationTransaction", () => {
  it("reruns a migration transaction that PostgreSQL rolled back as a deadlock victim", async () => {
    const { sql, statements } = fakeExecutor();
    const sleeps: number[] = [];
    let attempts = 0;

    await runMigrationTransaction(sql as never, async () => {
      attempts += 1;
      if (attempts < 3) throw deadlock();
    }, { sleep: async (ms) => { sleeps.push(ms); } });

    expect(attempts).toBe(3);
    expect(statements).toEqual(["BEGIN", "ROLLBACK", "BEGIN", "ROLLBACK", "BEGIN", "COMMIT"]);
    expect(sleeps).toHaveLength(2);
  });

  it("does not retry other migration failures", async () => {
    const { sql, statements } = fakeExecutor();
    const failure = Object.assign(new Error("syntax error"), { code: "42601" });
    let attempts = 0;

    await expect(runMigrationTransaction(sql as never, async () => {
      attempts += 1;
      throw failure;
    }, { sleep: async () => {} })).rejects.toBe(failure);

    expect(attempts).toBe(1);
    expect(statements).toEqual(["BEGIN", "ROLLBACK"]);
  });

  it("surfaces the deadlock after the bounded attempts are exhausted", async () => {
    const { sql } = fakeExecutor();
    let attempts = 0;

    await expect(runMigrationTransaction(sql as never, async () => {
      attempts += 1;
      throw deadlock();
    }, { maxAttempts: 3, sleep: async () => {} })).rejects.toMatchObject({ code: "40P01" });

    expect(attempts).toBe(3);
  });
});
