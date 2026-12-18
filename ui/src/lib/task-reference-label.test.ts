import { describe, expect, it } from "vitest";
import { chatAgentName, oneLineTitle, taskReferenceLabel } from "./task-reference-label";

describe("taskReferenceLabel (GRE-9168)", () => {
  it("names a task by its heading, with the number as secondary text", () => {
    expect(taskReferenceLabel({ title: "Verify the December invoices", identifier: "GRE-4240" })).toEqual({
      kind: "task",
      primary: "Verify the December invoices",
      secondary: "GRE-4240",
    });
  });

  it("names a personal agent chat by the agent, never by its stored title", () => {
    expect(taskReferenceLabel({ title: "John's chat with Everest", identifier: "GRE-296" })).toEqual({
      kind: "chat",
      primary: "Everest",
      secondary: "Chat",
    });
    expect(taskReferenceLabel({ title: "Chat with Everest", identifier: "GRE-12" }).primary).toBe("Everest");
  });

  it("treats a task with a conversation agent as a chat even with an unusual title", () => {
    const label = taskReferenceLabel({ title: "Everest", identifier: "GRE-1", conversationAgentId: "ag1" });
    expect(label.kind).toBe("chat");
    expect(label.primary).toBe("Everest");
  });

  it("does not mistake a task about chats for a chat", () => {
    expect(taskReferenceLabel({ title: "Fix the chat with Everest freezing on iPhone", identifier: "GRE-5" }).kind).toBe("task");
    expect(chatAgentName("Chat list tidy")).toBeNull();
  });

  it("leaves out the number when the task has none yet", () => {
    expect(taskReferenceLabel({ title: "Draft", identifier: null }).secondary).toBeNull();
  });
});

describe("oneLineTitle", () => {
  it("keeps a short heading whole and flattens line breaks", () => {
    expect(oneLineTitle("Reconcile\nthe   invoices")).toBe("Reconcile the invoices");
  });

  it("cuts a long heading at a word with an ellipsis, within the limit", () => {
    const long = "Reconcile every supplier invoice from December against the purchase orders and flag the mismatches";
    const line = oneLineTitle(long, 60);
    expect(line.length).toBeLessThanOrEqual(60);
    expect(line.endsWith("…")).toBe(true);
    expect(line).toBe("Reconcile every supplier invoice from December against the…");
  });

  it("drops trailing punctuation before the ellipsis", () => {
    expect(oneLineTitle("One, two, three, four, five", 16)).toBe("One, two, three…");
  });

  it("cuts inside a single long word rather than showing nothing", () => {
    expect(oneLineTitle("Supercalifragilisticexpialidocious", 10)).toBe("Supercali…");
  });
});
