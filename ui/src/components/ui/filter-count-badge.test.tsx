// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { FilterCountBadge } from "./filter-count-badge";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("renders the count with the status-running token, and keeps a caller's offset", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<FilterCountBadge className="-right-1 -top-1">2</FilterCountBadge>));
  const badge = container.querySelector('[data-slot="filter-count-badge"]');
  expect(badge?.textContent).toBe("2");
  // One token carries both themes; no raw colour name, so no theme can drift.
  expect(badge?.className).toContain("bg-status-running");
  expect(badge?.className).not.toMatch(/\bbg-blue-\d+/);
  expect(badge?.className).toContain("rounded-full");
  // tailwind-merge keeps the caller's offset and drops the default one.
  expect(badge?.className).toContain("-right-1");
  expect(badge?.className).not.toContain("-right-0.5");
  act(() => root.unmount());
});
