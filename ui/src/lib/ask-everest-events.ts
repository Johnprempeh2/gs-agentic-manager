import type { AskContext } from "./ask-everest";

/** Window event that opens the Ask Everest panel from anywhere, optionally with a question or a page's context. */
export const OPEN_ASK_EVEREST_EVENT = "gsam:open-ask-everest";

export interface OpenAskEverestDetail {
  question?: string;
  /** What the page is about: the panel shows it on a chip and sends it with the question. */
  context?: AskContext;
  /** Put this in the box for the person to send, instead of asking it straight away. */
  draft?: string;
}

export function openAskEverest(question?: string, context?: AskContext) {
  const detail: OpenAskEverestDetail = { question: question ?? "", ...(context ? { context } : {}) };
  window.dispatchEvent(new CustomEvent(OPEN_ASK_EVEREST_EVENT, { detail }));
}

/** Open the Ask Everest panel with `text` typed in the box, ready to send or edit. */
export function openAskEverestDraft(text: string) {
  const detail: OpenAskEverestDetail = { draft: text };
  window.dispatchEvent(new CustomEvent(OPEN_ASK_EVEREST_EVENT, { detail }));
}
