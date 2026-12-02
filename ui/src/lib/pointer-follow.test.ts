// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { gazeTowards, pointerFollowEnabled } from "./pointer-follow";

function media(matches: Record<string, boolean>) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: matches[query] ?? false }));
}
afterEach(() => vi.unstubAllGlobals());

describe("pointer follow", () => {
  it("looks straight ahead when the pointer is on the avatar and fully across when far away", () => {
    expect(gazeTowards(100, 100, 100, 100)).toEqual({ x: 0, y: 0 });
    expect(gazeTowards(0, 0, 1000, 0)).toEqual({ x: 1, y: 0 });
    const near = gazeTowards(0, 0, 0, 90);
    expect(near.x).toBeCloseTo(0);
    expect(near.y).toBeCloseTo(0.5);
  });
  it("follows only with a fine pointer and without reduced motion", () => {
    media({ "(hover: hover) and (pointer: fine)": true });
    expect(pointerFollowEnabled()).toBe(true);
    media({ "(hover: hover) and (pointer: fine)": true, "(prefers-reduced-motion: reduce)": true });
    expect(pointerFollowEnabled()).toBe(false);
    media({});
    expect(pointerFollowEnabled()).toBe(false);
  });
});
