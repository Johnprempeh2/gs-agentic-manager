import { createHash } from "node:crypto";

// Ported in part from upstream paperclip #25881: only what the standalone OAuth
// callback pages need. The upstream board-UI policy builder is not in our tree.

/** CSP hashes for every inline `<script>` body (scripts with `src` are skipped). */
export function inlineScriptHashes(html: string): string[] {
  const hashes = new Set<string>();
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (const match of html.matchAll(scriptPattern)) {
    const attributes = match[1] ?? "";
    const body = match[2] ?? "";
    if (/\ssrc\s*=/i.test(attributes) || body.length === 0) continue;
    hashes.add(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  return [...hashes];
}

/** CSP hashes for every inline `<style>` body. */
export function inlineStyleHashes(html: string): string[] {
  const hashes = new Set<string>();
  const stylePattern = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi;
  for (const match of html.matchAll(stylePattern)) {
    const body = match[1] ?? "";
    if (body.length === 0) continue;
    hashes.add(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  return [...hashes];
}

/**
 * A strict policy for a self-contained server-rendered HTML page: only the
 * page's own inline scripts and styles run (by hash), nothing loads from
 * anywhere, and no other site can frame it.
 */
export function buildStandaloneHtmlContentSecurityPolicy(
  html: string,
  options: {
    allowInlineStyleAttributes?: boolean;
    imgSources?: readonly string[];
  } = {},
): string {
  const scriptHashes = inlineScriptHashes(html);
  const styleHashes = inlineStyleHashes(html);
  const directives = [
    "default-src 'none'",
    `script-src ${scriptHashes.length > 0 ? scriptHashes.join(" ") : "'none'"}`,
    `style-src ${styleHashes.length > 0 ? styleHashes.join(" ") : "'none'"}`,
  ];
  if (options.allowInlineStyleAttributes) {
    directives.push("style-src-attr 'unsafe-inline'");
  }
  if (options.imgSources && options.imgSources.length > 0) {
    directives.push(`img-src ${options.imgSources.join(" ")}`);
  }
  directives.push("base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'");
  return directives.join("; ");
}
