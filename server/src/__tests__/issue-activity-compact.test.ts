import { describe, expect, it } from "vitest";
import { compactIssueActivity } from "../services/issue-activity-compact.js";

describe("compactIssueActivity", () => {
  it("drops the full referenced-task and visible-tool lists but keeps counts", () => {
    const referenced = Array.from({ length: 300 }, (_, i) => ({ id: `i${i}`, identifier: `ACME-${i}` }));
    const [comment, discovery] = compactIssueActivity([
      {
        id: "a",
        details: {
          commentId: "c1",
          addedReferencedIssues: [referenced[0]],
          currentReferencedIssues: referenced,
        },
      },
      {
        id: "b",
        details: { decision: "allow", visibleToolCount: 2, visibleTools: ["one", "two"] },
      },
    ]);
    expect(comment!.details).toEqual({
      commentId: "c1",
      addedReferencedIssues: [referenced[0]],
      currentReferencedIssueCount: 300,
    });
    expect(discovery!.details).toEqual({ decision: "allow", visibleToolCount: 2 });
  });

  it("leaves other entries untouched", () => {
    const event = { id: "c", details: { title: "Northwind" } };
    const nullDetails = { id: "d", details: null };
    expect(compactIssueActivity([event, nullDetails])).toEqual([event, nullDetails]);
    expect(compactIssueActivity([event])[0]).toBe(event);
  });
});
