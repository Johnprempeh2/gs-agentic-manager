// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { appearanceForPalette } from "@greatstone/shared";
import { OnboardingCharacter } from "./OnboardingCharacter";

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function render(awake: boolean) {
  await act(async () => root.render(<OnboardingCharacter appearance={appearanceForPalette("arctic-blue")} awake={awake} />));
}
const layers = () => Array.from(host.querySelectorAll<HTMLElement>('[data-slot="agent-avatar"]'));

it("shows a gray dozing gem until the agent wakes, then its coloured gem", async () => {
  await render(false);
  expect(layers()).toHaveLength(2);
  expect(host.querySelector("canvas")).toBeNull();
  expect(layers()[0].className).toContain("opacity-100");
  expect(layers()[1].className).toContain("opacity-0");
  expect(host.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Your agent, asleep");
  await render(true);
  expect(layers()[0].className).toContain("opacity-0");
  expect(layers()[1].className).toContain("opacity-100");
  expect(host.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Your agent");
});
