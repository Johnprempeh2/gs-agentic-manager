/**
 * The one fallback colour for a project that has no colour of its own.
 *
 * Every project dot, swatch and pill in the app falls back to the
 * `--project-none` token (ui/src/index.css) so the same project looks the
 * same on every screen. `--project-seed` is only the seed of the
 * new-project colour picker and must not be used as a display fallback
 * (GRE-8180, register row 532).
 */
export const PROJECT_NONE_TOKEN = "var(--project-none)";

let cachedHex: string | null = null;

/**
 * Hex value of `--project-none`, read once from the document.
 *
 * Contrast helpers such as `pickTextColorForPillBg` parse a hex string, so
 * they cannot take the `var()` form. Returns an empty string when there is
 * no document or the token is not set yet; callers treat that as "no colour"
 * and the helpers fall back to their default text colour.
 */
export function projectNoneHex(): string {
  if (cachedHex !== null) return cachedHex;
  if (typeof document === "undefined") return "";
  const value = getComputedStyle(document.documentElement).getPropertyValue("--project-none").trim();
  if (!value) return "";
  cachedHex = value;
  return value;
}

/** Test hook: forget the cached token value so a test can set a new one. */
export function resetProjectNoneHexForTests(): void {
  cachedHex = null;
}
