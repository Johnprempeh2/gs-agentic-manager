// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { appearanceForPalette } from "@greatstone/shared";
import { AgentAvatar } from "./AgentAvatar";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

// A long task thread re-renders hundreds of agent bubbles when transcript
// projection recreates its items. React 19 re-sets innerHTML whenever the
// dangerouslySetInnerHTML object changes identity, so the gem must hand it
// the same object until the drawn gem actually changes (GRE-9262).
it("keeps the drawn SVG when it re-renders with an equal agent", () => {
  const render = () => flushSync(() => root.render(<AgentAvatar agent={{ id: "agent-one", name: "One" }} size={24} />));
  render();
  const svg = host.querySelector("svg");
  expect(svg).not.toBeNull();
  render();
  render();
  expect(host.querySelector("svg")).toBe(svg);
});

it("redraws the SVG when the appearance changes", () => {
  const render = (palette: Parameters<typeof appearanceForPalette>[0]) => flushSync(() =>
    root.render(<AgentAvatar agent={{ id: "agent-one" }} appearance={appearanceForPalette(palette)} size={24} />),
  );
  render("bubblegum-sky");
  const first = host.querySelector("svg");
  const firstMarkup = host.innerHTML;
  render("bubblegum-sky");
  expect(host.querySelector("svg")).toBe(first);
  render("gs-lime");
  expect(host.innerHTML).not.toBe(firstMarkup);
});
