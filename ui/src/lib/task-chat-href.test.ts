import { describe, expect, it } from "vitest";
import { taskChatHref } from "./task-chat-href";

describe("taskChatHref", () => {
  it("opens a plain task link on its conversation, not its tree", () => {
    expect(taskChatHref("/issues/GRE-6797")).toBe("/issues/GRE-6797?view=task");
    expect(taskChatHref("/GRE/issues/GRE-6797")).toBe("/GRE/issues/GRE-6797?view=task");
  });

  it("leaves links that already say where to land", () => {
    expect(taskChatHref("/issues/GRE-44#interaction-int-1")).toBe("/issues/GRE-44#interaction-int-1");
    expect(taskChatHref("/issues/GRE-44?view=task")).toBe("/issues/GRE-44?view=task");
    expect(taskChatHref("/issues/GRE-44/tree")).toBe("/issues/GRE-44/tree");
    expect(taskChatHref(null)).toBeNull();
  });
});
