/** Calls GSAM's own API over loopback with a call's board key. */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface LoopbackContext {
  baseUrl: string;
  token: string;
  fetchImpl?: FetchLike;
}

export async function gsamRequest<T>(ctx: LoopbackContext, pathAndQuery: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const fetchImpl = ctx.fetchImpl ?? ((input, requestInit) => fetch(input, requestInit));
  const response = await fetchImpl(`${ctx.baseUrl}/api${pathAndQuery}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${ctx.token}`,
      Accept: "application/json",
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  if (!response.ok) {
    let message = text.slice(0, 200);
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) message = parsed.error;
    } catch {
      // keep raw
    }
    throw new Error(`GSAM said ${response.status}: ${message}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

