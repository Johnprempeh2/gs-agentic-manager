// Loaded into a throwaway server only (`node --import`): its calls to the chat
// apps go to `pretend-provider.mjs` instead. Nothing here ships.
const to = new URL(process.env.GSAM_TEST_PROVIDER ?? "http://127.0.0.1:34227");
if (to.hostname !== "127.0.0.1") throw new Error("The pretend provider must be on this machine");
const hosts = new Set(["api.telegram.org", "discord.com", "slack.com", "login.microsoftonline.com", "api.agentmail.to", "api.github.com", "spectrum.photon.codes"]);
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!hosts.has(url.hostname)) return real(input, init);
  const there = new URL(`/${url.hostname}${url.pathname}${url.search}`, to);
  return input instanceof Request ? real(new Request(there, input), init) : real(there, init);
};
