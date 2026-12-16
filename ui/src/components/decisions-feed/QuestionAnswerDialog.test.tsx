// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AskUserQuestionsQuestion } from "@greatstone/shared";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));

vi.mock("../../api/client", () => ({ api: { get: api.get, post: api.post, patch: api.patch } }));
vi.mock("../AttentionInteractionResolver", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../AttentionInteractionResolver")>()),
  AttentionInteractionResolver: ({ interactionId }: { interactionId: string }) => (
    <div data-testid="inline-question">{interactionId}</div>
  ),
}));

import { QuestionAnswerDialog, draftAnswers } from "./QuestionAnswerDialog";

const QUESTIONS: AskUserQuestionsQuestion[] = [
  {
    id: "month",
    prompt: "Which month should we launch?",
    selectionMode: "single",
    required: true,
    options: [
      { id: "nov", label: "November" },
      { id: "dec", label: "December" },
    ],
  },
  { id: "market", prompt: "Anything else for the launch?", selectionMode: "single", options: [] },
];

function interaction(kind = "ask_user_questions") {
  return {
    id: "int-1",
    companyId: "company-1",
    issueId: "issue-44",
    kind,
    status: "pending",
    continuationPolicy: "wake_assignee",
    payload: kind === "ask_user_questions" ? { version: 1, questions: QUESTIONS } : { version: 1, prompt: "Publish it?" },
    createdAt: "2026-12-16T07:00:00.000Z",
    updatedAt: "2026-12-16T07:00:00.000Z",
  };
}

let container: HTMLDivElement;
let root: Root;
const onAnswered = vi.fn();
const onOpenChange = vi.fn();

async function render() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <QuestionAnswerDialog
          open
          onOpenChange={onOpenChange}
          companyId="company-1"
          issueId="issue-44"
          interactionId="int-1"
          title="GRE-44 Pick the launch month"
          onAnswered={onAnswered}
        />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function button(label: string): HTMLButtonElement {
  const match = [...document.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === label);
  if (!match) throw new Error(`No button "${label}"`);
  return match as HTMLButtonElement;
}

async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function typeInto(element: HTMLTextAreaElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  api.get.mockReset();
  api.post.mockReset();
  api.patch.mockReset();
  onAnswered.mockReset();
  onOpenChange.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

describe("QuestionAnswerDialog (GRE-8805)", () => {
  it("walks through the questions one at a time, then sends every answer and wakes the agent", async () => {
    api.get.mockResolvedValue([interaction()]);
    api.post.mockResolvedValue({ ...interaction(), status: "answered" });
    await render();

    expect(api.get).toHaveBeenCalledWith("/issues/issue-44/interactions");
    expect(document.body.textContent).toContain("Question 1 of 2");
    expect(document.body.textContent).toContain("Which month should we launch?");
    expect(document.body.textContent).not.toContain("Anything else for the launch?");
    // A required question must be answered before moving on.
    expect(button("Next").disabled).toBe(true);
    await click([...document.querySelectorAll("[role='radio']")].find((entry) => entry.textContent === "December")!);
    expect(button("Next").disabled).toBe(false);
    await click(button("Next"));

    expect(document.body.textContent).toContain("Question 2 of 2");
    expect(document.body.textContent).toContain("Anything else for the launch?");
    typeInto(document.querySelector("textarea[aria-label='Your answer']") as HTMLTextAreaElement, "Start in the UK.");
    await click(button("Send answers"));

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith("/issues/issue-44/interactions/int-1/respond", {
      answers: [
        { questionId: "month", optionIds: ["dec"] },
        { questionId: "market", optionIds: [], otherText: "Start in the UK." },
      ],
    });
    expect(api.patch).not.toHaveBeenCalled();
    expect(onAnswered).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps earlier answers when going Back", async () => {
    api.get.mockResolvedValue([interaction()]);
    await render();
    await click([...document.querySelectorAll("[role='radio']")].find((entry) => entry.textContent === "November")!);
    await click(button("Next"));
    await click(button("Back"));
    const picked = [...document.querySelectorAll("[role='radio']")].find((entry) => entry.getAttribute("aria-checked") === "true");
    expect(picked?.textContent).toBe("November");
  });

  it("answers a confirmation with its own card inside the pop-up", async () => {
    api.get.mockResolvedValue([interaction("request_confirmation")]);
    await render();
    expect(document.querySelector("[data-testid='inline-question']")?.textContent).toBe("int-1");
  });

  it("has no button that cancels or tables the task", async () => {
    api.get.mockResolvedValue([interaction()]);
    await render();
    const labels = [...document.querySelectorAll("button")].map((entry) => entry.textContent?.trim() ?? "");
    expect(labels.some((label) => /not now|cancel/i.test(label))).toBe(false);
  });
});

describe("draftAnswers", () => {
  it("skips unanswered questions and drops a note a closed question cannot take", () => {
    const closed: AskUserQuestionsQuestion = { ...QUESTIONS[0]!, allowOther: false };
    expect(draftAnswers([closed, QUESTIONS[1]!], {
      month: { optionIds: ["nov"], note: "ignored" },
      market: { optionIds: [], note: "  " },
    })).toEqual([{ questionId: "month", optionIds: ["nov"] }]);
  });
});
