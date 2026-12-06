import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { THEME_COLORS, readCssBackground } from "./theme-color";

// GRE-7477: the phone browser bar (meta theme-color) must be painted the same
// colour as the page background, in both themes. The constant lives in
// theme-color.ts; two files cannot import it and keep a literal copy. This test
// fails as soon as any copy drifts from the `--background` token in index.css.

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

describe("theme-color constants", () => {
  const css = read("../index.css");

  it("reads the light and dark --background tokens out of index.css", () => {
    expect(readCssBackground(css, "light")).toMatch(/^#[0-9a-f]{6}$/i);
    expect(readCssBackground(css, "dark")).toMatch(/^#[0-9a-f]{6}$/i);
    expect(readCssBackground("body { color: red; }", "light")).toBeNull();
  });

  it("THEME_COLORS equals the CSS --background token in each theme", () => {
    expect(THEME_COLORS.light.toLowerCase()).toBe(readCssBackground(css, "light")?.toLowerCase());
    expect(THEME_COLORS.dark.toLowerCase()).toBe(readCssBackground(css, "dark")?.toLowerCase());
  });

  it("the inline boot script in index.html carries the same values", () => {
    const html = read("../../index.html");
    const dark = /const darkThemeColor = "([^"]+)"/.exec(html)?.[1];
    const light = /const lightThemeColor = "([^"]+)"/.exec(html)?.[1];
    expect(dark).toBe(THEME_COLORS.dark);
    expect(light).toBe(THEME_COLORS.light);
    // The static <meta> is the pre-script default and must be one of the two.
    const meta = /<meta name="theme-color" content="([^"]+)"/.exec(html)?.[1];
    expect([THEME_COLORS.light, THEME_COLORS.dark]).toContain(meta);
  });

  it("the web manifest theme_color is the dark value (installed app is dark by default)", () => {
    const manifest = JSON.parse(read("../../public/site.webmanifest")) as {
      theme_color?: string;
      background_color?: string;
    };
    expect(manifest.theme_color).toBe(THEME_COLORS.dark);
    expect(manifest.background_color).toBe(THEME_COLORS.dark);
  });
});
