// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { earlyFetchPlugin, earlyFetchScript } from "./vite-early-fetch";
import { takeEarlyResponse } from "./early-fetch";
import { ISSUE_DETAIL_PATH } from "./issue-detail-path";

const ALWAYS = ["/api/health", "/api/auth/get-session"];
const ROUTES = [
  { path: ISSUE_DETAIL_PATH, fetches: ["/api/issues/$1", "/api/issues/$1/comments?order=desc&limit=50"], plainOnly: ["/api/issues/$1/tree"] },
];

/** Runs the inline script the way the browser would, with `fetch` stubbed. */
function runScript(pathname: string, search = "") {
  const fetched: string[] = [];
  vi.stubGlobal("fetch", (url: string) => {
    fetched.push(url);
    return Promise.resolve(new Response("{}"));
  });
  window.history.replaceState({}, "", `${pathname}${search}`);
  const script = earlyFetchScript(ALWAYS, ROUTES);
  const body = script.replace(/^<script>/, "").replace(/<\/script>$/, "");
  // eslint-disable-next-line no-new-func
  new Function(body)();
  return fetched;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.__gsamEarlyFetch;
});

describe("earlyFetchScript", () => {
  it("fetches the shared URLs and a task's URLs for a plain task address, and parks each promise", () => {
    const fetched = runScript("/GRE/issues/GRE-12");
    expect(fetched).toEqual([
      "/api/health",
      "/api/auth/get-session",
      "/api/issues/GRE-12",
      "/api/issues/GRE-12/comments?order=desc&limit=50",
      "/api/issues/GRE-12/tree",
    ]);
    expect(Object.keys(window.__gsamEarlyFetch ?? {})).toEqual(fetched);
  });

  it("leaves out the plain-only URLs when the address has a query or hash", () => {
    expect(runScript("/GRE/issues/GRE-12", "?view=task")).not.toContain("/api/issues/GRE-12/tree");
  });

  it("fetches only the shared URLs on any other address", () => {
    expect(runScript("/GRE/dashboard")).toEqual(ALWAYS);
  });

  it("sends the request the way the API client does", () => {
    const init = vi.fn(() => Promise.resolve(new Response("{}")));
    vi.stubGlobal("fetch", init);
    window.history.replaceState({}, "", "/GRE/dashboard");
    const body = earlyFetchScript(["/api/health"], []).replace(/^<script>/, "").replace(/<\/script>$/, "");
    // eslint-disable-next-line no-new-func
    new Function(body)();
    const [, options] = init.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(options.credentials).toBe("include");
    expect(options.headers["Content-Type"]).toBe("application/json");
    expect(options.headers["X-Paperclip-Route"]).toBe("/GRE/dashboard");
  });

  it("marks a failed fetch handled so the startup guard does not report it, and still hands the failure on", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
    window.history.replaceState({}, "", "/GRE/dashboard");
    const body = earlyFetchScript(["/api/health"], []).replace(/^<script>/, "").replace(/<\/script>$/, "");
    // eslint-disable-next-line no-new-func
    new Function(body)();
    await expect(takeEarlyResponse("/api/health")).rejects.toThrow("offline");
  });
});

describe("takeEarlyResponse", () => {
  it("hands a parked response out once", async () => {
    const response = new Response("{}");
    window.__gsamEarlyFetch = { "/api/health": Promise.resolve(response) };
    await expect(takeEarlyResponse("/api/health")).resolves.toBe(response);
    expect(takeEarlyResponse("/api/health")).toBeNull();
  });

  it("is null when nothing was parked", () => {
    expect(takeEarlyResponse("/api/health")).toBeNull();
  });
});

describe("earlyFetchPlugin", () => {
  it("puts the script first in <head>", () => {
    const plugin = earlyFetchPlugin(ALWAYS, ROUTES);
    const handler = (plugin.transformIndexHtml as { handler: (html: string) => string }).handler;
    const html = handler("<html><head><meta charset=\"UTF-8\" /><script type=\"module\" src=\"/src/main.tsx\"></script></head></html>");
    expect(html.indexOf("__gsamEarlyFetch")).toBeLessThan(html.indexOf("<meta"));
    expect(html).toContain(ISSUE_DETAIL_PATH.source.replace(/\\/g, "\\\\"));
  });
});
