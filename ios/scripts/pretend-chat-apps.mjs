// Loaded into a throwaway server only (`node --import`): its calls to the chat
// apps go to `pretend-provider.mjs` instead. Nothing here ships.
import http from "node:http";
import tls from "node:tls";

const to = new URL(process.env.GSAM_TEST_PROVIDER ?? "http://127.0.0.1:34227");
if (to.hostname !== "127.0.0.1") throw new Error("The pretend provider must be on this machine");
const hosts = new Set(["oauth2.googleapis.com", "api.telegram.org", "discord.com", "slack.com", "login.microsoftonline.com", "api.agentmail.to", "api.github.com", "spectrum.photon.codes"]);
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!hosts.has(url.hostname)) return real(input, init);
  const there = new URL(`/${url.hostname}${url.pathname}${url.search}`, to);
  return input instanceof Request ? real(new Request(there, input), init) : real(there, init);
};

// Google's and Microsoft's mail is the pretend one, over TLS.
const mail = new Set(["imap.gmail.com", "outlook.office365.com"]), connect = tls.connect;
tls.connect = (options, ...rest) => mail.has(options?.host)
  ? connect({ ...options, host: to.hostname, port: Number(to.port) + 2, servername: undefined, rejectUnauthorized: false }, ...rest)
  : connect(options, ...rest);

// So is the page a mailbox's sign-in opens in the browser.
const end = http.ServerResponse.prototype.end;
http.ServerResponse.prototype.end = function (body, ...rest) {
  if (this.req?.originalUrl?.endsWith("/mailbox-oauth/start") && body && !this.headersSent) {
    body = Buffer.from(String(body).replace(/https:\/\/(accounts\.google\.com|login\.microsoftonline\.com)\//, `https://${to.host}/$1/`));
    this.setHeader("content-length", body.length);
  }
  return end.call(this, body, ...rest);
};
