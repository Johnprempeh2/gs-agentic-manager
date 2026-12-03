// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

import { EntityRow } from "./EntityRow";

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

describe("EntityRow keyboard access (GRE-7059)", () => {
  const mounted: Array<() => void> = [];
  afterEach(() => {
    while (mounted.length) mounted.pop()?.();
  });

  it("gives an onClick-only row a tab stop and the button role, and fires on Enter and Space", () => {
    const onClick = vi.fn();
    const m = mount(<EntityRow title="Alpha" onClick={onClick} />);
    mounted.push(m.unmount);

    const row = m.container.querySelector('[role="button"]');
    expect(row).not.toBeNull();
    expect(row?.getAttribute("tabindex")).toBe("0");

    press(row!, "Enter");
    press(row!, " ");
    expect(onClick).toHaveBeenCalledTimes(2);

    press(row!, "Escape");
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("does not fire the row when a key lands on a control in its trailing slot", () => {
    const onClick = vi.fn();
    const onTrailing = vi.fn();
    const m = mount(
      <EntityRow
        title="Alpha"
        onClick={onClick}
        trailing={
          <button type="button" data-testid="inner" onClick={onTrailing}>
            Go
          </button>
        }
      />,
    );
    mounted.push(m.unmount);

    const inner = m.container.querySelector('[data-testid="inner"]');
    press(inner!, "Enter");
    expect(onClick).not.toHaveBeenCalled();
  });

  it("keeps a linked row a plain link, with no button role", () => {
    const m = mount(<EntityRow title="Alpha" to="/issues/GRE-1" />);
    mounted.push(m.unmount);
    expect(m.container.querySelector("a[href='/issues/GRE-1']")).not.toBeNull();
    expect(m.container.querySelector('[role="button"]')).toBeNull();
  });

  it("adds no focus or role attributes to a static row", () => {
    const m = mount(<EntityRow title="Alpha" />);
    mounted.push(m.unmount);
    expect(m.container.querySelector("[tabindex]")).toBeNull();
    expect(m.container.querySelector("[role]")).toBeNull();
  });
});
