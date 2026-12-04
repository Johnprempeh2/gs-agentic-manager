import type { KeyboardEvent } from "react";

/**
 * Keyboard activation for a non-button element that acts like a button
 * (`role="button"` + `tabIndex={0}`). Enter and Space call `handler`, the
 * same keys a real `<button>` answers to. The key must land on the element
 * itself: a press on a nested control (a button in a row's trailing slot)
 * bubbles up here too and must not also activate the row.
 *
 * Space is cancelled so the page does not scroll; Enter is cancelled so a
 * surrounding form does not submit.
 */
export function activateOnEnterOrSpace<T extends HTMLElement>(
  handler: (() => void) | undefined,
): ((event: KeyboardEvent<T>) => void) | undefined {
  if (!handler) return undefined;
  return (event) => {
    if (event.target !== event.currentTarget) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    handler();
  };
}
