import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hexContrastRatio } from "@/lib/color-contrast";
import { TIMELINE_COLORS, TIMELINE_MARK_COLORS } from "./layout";

/**
 * GRE-8708: every mark on the Timeline chart must clear the WCAG 1.4.11
 * non-text floor (3:1) against the card it is drawn on, in both themes.
 * The old cancelled stroke (#9aa3ad) sat at 2.56:1 on the light card.
 *
 * Token values are read from ui/src/index.css so the test follows the theme
 * rather than a copy of it. The first declaration of each token is the light
 * (`:root`) value, the second is the `.dark` value.
 */
const NON_TEXT_MIN = 3;
const LEGACY_CANCELLED_GREY = "#9aa3ad";

const css = readFileSync(path.resolve(__dirname, "../../index.css"), "utf8");

function themeValues(token: string): { light: string; dark: string } {
  const re = new RegExp(`^\\s*--${token}:\\s*(#[0-9a-fA-F]{6})\\b`, "gm");
  const found = Array.from(css.matchAll(re), (m) => m[1]);
  // `:root`, `.dark`, then a forced-colours / print fallback that repeats the light value.
  expect(found.length, `expected at least two --${token} declarations in index.css`).toBeGreaterThanOrEqual(2);
  return { light: found[0], dark: found[1] };
}

const CARD = themeValues("card");
const TOKENS: Record<string, { light: string; dark: string }> = {
  "--color-foreground": themeValues("foreground"),
  "--color-muted-foreground": themeValues("muted-foreground"),
};

/** Resolve a mark colour (hex or `var(--color-x)`) to its hex in a theme. */
function resolve(color: string, theme: "light" | "dark"): string {
  const m = /^var\((--[a-z0-9-]+)\)$/i.exec(color.trim());
  if (!m) return color;
  const token = TOKENS[m[1]];
  if (!token) throw new Error(`timeline-colors.test: add ${m[1]} to TOKENS`);
  return token[theme];
}

describe("Timeline mark colours (WCAG 1.4.11, 3:1 on the chart card)", () => {
  const marks = Object.entries(TIMELINE_MARK_COLORS);

  it.each(marks)("%s clears 3:1 on the light card", (_name, color) => {
    const ratio = hexContrastRatio(resolve(color, "light"), CARD.light);
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(NON_TEXT_MIN);
  });

  it.each(marks)("%s clears 3:1 on the dark card", (_name, color) => {
    const ratio = hexContrastRatio(resolve(color, "dark"), CARD.dark);
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(NON_TEXT_MIN);
  });

  it("the cancelled stroke is the muted-foreground token, not a fixed grey", () => {
    expect(TIMELINE_COLORS.cancelled).toBe("var(--color-muted-foreground)");
  });

  it("would fail on the old #9aa3ad grey in light mode", () => {
    const ratio = hexContrastRatio(LEGACY_CANCELLED_GREY, CARD.light);
    expect(ratio!).toBeLessThan(NON_TEXT_MIN);
  });

  it("the hollow-bar fills are only legible because of their outline", () => {
    // Documents why TIMELINE_BAR_STROKE must stay on delegated/automation bars.
    const delegated = hexContrastRatio(TIMELINE_COLORS.delegated, CARD.light)!;
    const automation = hexContrastRatio(TIMELINE_COLORS.automation, CARD.light)!;
    expect(Math.min(delegated, automation)).toBeLessThan(NON_TEXT_MIN);
  });
});
