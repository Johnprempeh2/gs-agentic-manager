// @vitest-environment jsdom
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { appearanceForPalette, resolveAgentAppearance } from "@greatstone/shared";
import { AgentAvatar } from "./AgentAvatar";
import { ManagedRoutinesList } from "./ManagedRoutinesList";

vi.mock("@/lib/router", () => ({ Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => <a href={to} {...props}>{children}</a> }));
const routines = [{ key: "routine", title: "Daily summary", status: "active", assigneeAgentId: "agent-one" }];
function avatarLook(markup: string) {
  const document = new DOMParser().parseFromString(markup, "text/html");
  const avatar = document.querySelector('[data-slot="agent-avatar"]');
  return { style: avatar?.getAttribute("data-gem-style"), cut: avatar?.getAttribute("data-gem-cut"), fill: avatar?.innerHTML.match(/stop-color="(#[0-9a-f]+)"/i)?.[1] };
}
function expectedLook(appearance: ReturnType<typeof resolveAgentAppearance>) {
  return avatarLook(renderToStaticMarkup(<AgentAvatar appearance={appearance} size={16} />));
}
describe("routine agent identities", () => {
  it("keeps a saved palette for agents without legacy icons", () => {
    const appearance = appearanceForPalette("bubblegum-sky");
    const markup = renderToStaticMarkup(<ManagedRoutinesList routines={routines} agents={[{ id: "agent-one", name: "One", appearance, icon: null }]} />);
    expect(avatarLook(markup)).toEqual(expectedLook(resolveAgentAppearance(appearance, "agent-one")));
  });
  it("uses the assignee ID for a stable fallback before the agent summary loads", () => {
    const markup = renderToStaticMarkup(<ManagedRoutinesList routines={routines} />);
    expect(avatarLook(markup)).toEqual(expectedLook(resolveAgentAppearance(null, "agent-one")));
  });
});
