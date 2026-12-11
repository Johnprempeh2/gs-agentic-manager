/**
 * API responses the page started fetching before the app's code arrived.
 *
 * On a cold task URL the first requests the page needs (the task, its comments,
 * the session) used to start only once the boot bundle had downloaded and run,
 * about 300 ms in, and then queue behind the page's hundred script files on the
 * browser's six connections (GRE-8208). A tiny inline script in index.html
 * (lib/vite-early-fetch) now issues them as the HTML is parsed and parks the
 * promises on `window.__gsamEarlyFetch`, keyed by URL. The API client takes a
 * parked response the first time it asks for that URL, so nothing is fetched
 * twice and every caller sees the same response it would have fetched itself.
 */

declare global {
  interface Window {
    __gsamEarlyFetch?: Record<string, Promise<Response> | undefined>;
  }
}

/** The parked fetch for `url` (for example `/api/health`), once; null when there is none. */
export function takeEarlyResponse(url: string): Promise<Response> | null {
  if (typeof window === "undefined") return null;
  const parked = window.__gsamEarlyFetch;
  const response = parked?.[url];
  if (!parked || !response) return null;
  delete parked[url];
  return response;
}
