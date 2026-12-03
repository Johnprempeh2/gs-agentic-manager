import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const skillPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../onboarding-assets/first-task/skills/first-task/SKILL.md",
);

// Upstream 1aa0c3639: after an interview plan was approved, the agent could
// close onboarding without creating the work tasks.
describe("first-task skill execution approval", () => {
  it("treats an approved interview plan as approval to start the work", async () => {
    const body = (await fs.readFile(skillPath, "utf8")).replace(/\s+/g, " ");

    expect(body).toContain("The interview path and requests to build, improve, or deliver something are execution requests");
    expect(body).toContain("Treat a request as plan-only only when the user explicitly limits the deliverable to planning");
    expect(body).toContain("Approve this plan and start the described work.");
    expect(body).toContain("For an accepted interview execution plan, create or resume the minimum execution tasks");
    expect(body).toContain("Start that work without asking the user to approve the same scope again");
    expect(body).toContain("A saved, approved plan alone does not complete an execution request");
    // The plan-only path still stops at the plan.
    expect(body).toContain("Approve this plan only; do not start implementation.");
    expect(body).toContain("For a plan-only request, retain the accepted plan on this task");
  });
});
