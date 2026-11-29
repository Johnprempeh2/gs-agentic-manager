// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { MemberAiAccessEntry } from "@greatstone/shared";
import { AccessCell } from "./AiAccessSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base: MemberAiAccessEntry = { provider: "anthropic", source: "none", connectionId: null, accountName: null, teamName: null, selectedAgentsOnly: false };

async function render(entry: MemberAiAccessEntry) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<AccessCell entry={entry} />));
  const text = container.textContent;
  await act(async () => root.unmount());
  container.remove();
  return text;
}

describe("AccessCell", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  it("says plainly when a person has no key", async () => {
    expect(await render(base)).toContain("No key");
  });

  it("names the account and how the person gets it", async () => {
    expect(await render({ ...base, source: "personal", accountName: "My Claude" })).toBe("My ClaudeTheir own key");
    expect(await render({ ...base, source: "named", accountName: "Ben's Claude" })).toContain("Shared with them by name");
    expect(await render({ ...base, source: "team", accountName: "Sales Claude", teamName: "Sales" })).toContain("Through Sales");
    expect(await render({ ...base, source: "everyone", accountName: "Company Claude", selectedAgentsOnly: true })).toContain("Shared with everyone. Selected agents only");
  });
});
