import type { Plugin } from "vite";

/**
 * Start a page's first API requests as the HTML is parsed (GRE-8208).
 *
 * Writes a tiny inline script at the top of <head>, before the app's script and
 * modulepreload links, so its requests take the browser's connections first.
 * The script fetches the URLs every page needs, plus, when the address matches
 * a route, that route's URLs with `$1` replaced by the first capture group (the
 * task's reference). Each promise is parked on `window.__gsamEarlyFetch` under
 * its URL; `lib/early-fetch` hands it to the API client when the app asks for
 * that URL, so the request is made once and the app sees the same response.
 * A failed fetch is caught there and surfaces, as it would have, to the caller.
 */

export type EarlyFetchRoute = {
  /** The address pattern, with the task's reference as the first group. */
  path: RegExp;
  /** URL templates fetched on a matching address. */
  fetches: string[];
  /** Templates fetched only for a plain address (no query, no hash), like the task's tree. */
  plainOnly?: string[];
};

export function earlyFetchScript(always: string[], routes: EarlyFetchRoute[]): string {
  const table = JSON.stringify(routes.map((route) => [route.path.source, route.fetches, route.plainOnly ?? []]));
  return (
    "<script>(function(){" +
    'var p=location.pathname,q=!(location.search||location.hash),m=window.__gsamEarlyFetch=window.__gsamEarlyFetch||{};' +
    "function f(u){try{var r=fetch(u,{credentials:\"include\",headers:{" +
    '"Accept":"application/json","Content-Type":"application/json",' +
    '"X-Paperclip-Tab-Visible":document.visibilityState==="hidden"?"hidden":document.hasFocus()?"focused":"visible",' +
    '"X-Paperclip-Route":p}});r.catch(function(){});m[u]=r}catch(e){}}' +
    `var a=${JSON.stringify(always)};for(var i=0;i<a.length;i++)f(a[i]);` +
    `var r=${table};for(var j=0;j<r.length;j++){var x=new RegExp(r[j][0]).exec(p);if(!x)continue;var g=x[1]||"";` +
    'r[j][1].forEach(function(t){f(t.replace("$1",g))});if(q)r[j][2].forEach(function(t){f(t.replace("$1",g))})}' +
    "})()</script>"
  );
}

export function earlyFetchPlugin(always: string[], routes: EarlyFetchRoute[]): Plugin {
  return {
    name: "gsam-early-fetch",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        // First thing in <head>: its requests must be issued before any script or preload is discovered.
        return html.replace(/<head>/i, (tag) => `${tag}\n    ${earlyFetchScript(always, routes)}`);
      },
    },
  };
}
