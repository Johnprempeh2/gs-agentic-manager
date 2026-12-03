// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Zap } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

import { MetricCard } from "./MetricCard";

function mount(node: ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function press(el: Element, key: string) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

describe("MetricCard", () => {
  const mounted: Array<() => void> = [];
  afterEach(() => {
    while (mounted.length) mounted.pop()?.();
  });

  it("gives an onClick-only card a tab stop and the button role, and fires on Enter and Space (GRE-7059)", () => {
    const onClick = vi.fn();
    const m = mount(<MetricCard icon={Zap} value={3} label="Open" onClick={onClick} />);
    mounted.push(m.unmount);

    const card = m.container.querySelector('[role="button"]');
    expect(card).not.toBeNull();
    expect(card?.getAttribute("tabindex")).toBe("0");

    press(card!, "Enter");
    press(card!, " ");
    expect(onClick).toHaveBeenCalledTimes(2);

    press(card!, "a");
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("renders a link, not a button role, when `to` is given", () => {
    const m = mount(<MetricCard icon={Zap} value={3} label="Open" to="/issues" />);
    mounted.push(m.unmount);
    expect(m.container.querySelector("a[href='/issues']")).not.toBeNull();
    expect(m.container.querySelector('[role="button"]')).toBeNull();
  });

  it("adds no focus or role attributes to a static card", () => {
    const m = mount(<MetricCard icon={Zap} value={3} label="Open" />);
    mounted.push(m.unmount);
    expect(m.container.querySelector("[tabindex]")).toBeNull();
    expect(m.container.querySelector("[role]")).toBeNull();
  });
});
