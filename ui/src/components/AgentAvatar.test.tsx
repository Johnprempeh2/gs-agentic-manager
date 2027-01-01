// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { appearanceForPalette, gemLook } from "@greatstone/shared";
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
  vi.useRealTimers();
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

it("shows the server's picture of the stone with the face on top, and draws the gem itself when that fails", () => {
  vi.useFakeTimers();
  flushSync(() => root.render(<AgentAvatar appearance={gemLook("gs-tide", "refined", "star", "wink")} size={48} />));
  const picture = host.querySelector("img")!;
  // The face is drawn here so it can move; the picture must not have one too.
  expect(picture.getAttribute("src")).toBe("/api/agent-avatars/gem-v2/gs-tide/refined.star.none.rest.png?size=48&scale=2");
  const layer = host.querySelector("svg")!.parentElement!;
  expect(layer.className).toContain("opacity-0");
  flushSync(() => picture.dispatchEvent(new Event("load")));
  expect(layer.className).not.toContain("opacity-0");

  flushSync(() => picture.dispatchEvent(new Event("error")));
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector("svg")?.innerHTML).toContain("stop-color");
  // A busy server gets another try; a broken one is left alone after three.
  for (const wait of [5000, 10000, 15000]) {
    flushSync(() => void vi.advanceTimersByTime(wait));
    flushSync(() => host.querySelector("img")!.dispatchEvent(new Event("error")));
  }
  flushSync(() => void vi.advanceTimersByTime(60000));
  expect(host.querySelector("img")).toBeNull();
  // Another look gets its own chance.
  flushSync(() => root.render(<AgentAvatar appearance={gemLook("gs-lime", "refined", "star", "wink")} size={48} />));
  expect(host.querySelector("img")).not.toBeNull();
});

it("draws the flat style without a picture", () => {
  flushSync(() => root.render(<AgentAvatar appearance={gemLook("gs-tide", "flat", "heart")} size={48} />));
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector("svg")).not.toBeNull();
});
