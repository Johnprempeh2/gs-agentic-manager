/**
 * The `<meta name="theme-color">` values: what mobile Safari and Chrome paint
 * their browser bar with. They must equal the page `--background` token in
 * `ui/src/index.css` (`:root` for light, `.dark` for dark) or the bar shows a
 * seam against the page (GRE-7477).
 *
 * Two places cannot import this module and carry their own literal copy:
 * the inline boot script in `ui/index.html` (runs before any module loads) and
 * `ui/public/site.webmanifest` (static JSON). `theme-color.test.ts` fails when
 * any copy drifts from the CSS, so change the token, then this file, then the
 * two copies together.
 */
export const THEME_COLORS = {
  light: "#e9ede3",
  dark: "#121212",
} as const;

export type ThemeColorKey = keyof typeof THEME_COLORS;

/** Read the `--background` value for a theme out of the index.css source. */
export function readCssBackground(css: string, theme: ThemeColorKey): string | null {
  const selector = theme === "dark" ? /^\.dark\s*\{/m : /^:root\s*\{/m;
  const start = css.search(selector);
  if (start < 0) return null;
  const block = css.slice(start);
  const match = /--background:\s*([^;]+);/.exec(block);
  return match ? match[1].trim() : null;
}
