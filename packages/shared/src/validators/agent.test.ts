import { describe, expect, it } from "vitest";
import { resetAgentSessionSchema } from "./agent.js";

describe("reset agent session schema", () => {
  it.each([{}, { taskKey: null }])("accepts a full reset request: %j", payload => {
    expect(resetAgentSessionSchema.parse(payload)).toEqual(payload);
  });
  it("trims a task key", () => {
    expect(resetAgentSessionSchema.parse({ taskKey: "  task-1  " })).toEqual({ taskKey: "task-1" });
  });
  it.each(["", "   ", "\t\n"])("rejects a blank task key %j", taskKey => {
    const result = resetAgentSessionSchema.safeParse({ taskKey });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: ["taskKey"] }),
    ]));
  });
});
