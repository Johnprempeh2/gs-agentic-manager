/**
 * Loader hooks for `benchmark-skill-preparation.ts` (GRE-9866). `ghFetch` dials pinned
 * sockets through `guardedRemoteHttpFetch`, so stubbing `globalThis.fetch` alone lets the
 * benchmark reach the real network. This swaps that one export for a call to
 * `globalThis.fetch` (the benchmark's counting stub) and keeps every other export real.
 */
const TARGET = /\/server\/src\/services\/remote-http-fetch\.(ts|js)$/;
const ORIGINAL = "skill-prep-original";

export async function load(url, context, nextLoad) {
  if (!TARGET.test(url)) return nextLoad(url, context);
  const original = `${url}?${ORIGINAL}`;
  return {
    format: "module",
    shortCircuit: true,
    source: `export * from ${JSON.stringify(original)};
export async function guardedRemoteHttpFetch(url, init) {
  return globalThis.fetch(String(url), { ...init, redirect: "manual" });
}
`,
  };
}
