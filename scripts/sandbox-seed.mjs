#!/usr/bin/env node
// Seeds a fresh sandbox with the state an owner-facing check starts from
// (GRE-8840): an owner who signed up and claimed the board, one company, and
// its lead agent. It uses only the app's own HTTP routes, the same ones the
// sign-up page and the onboarding wizard call, and saves the owner's session
// cookie and the ids so later requests can act as the owner.
//
//   pnpm sandbox:seed --url http://localhost:<port> [--company <name>] [--lead <name>] [--out <file>]
//
// The sandbox must run authenticated (sign-up does not exist in local_trusted):
//   BETTER_AUTH_SECRET=<any random string> pnpm dev:once --data-dir ./tmp/sandbox --authenticated-private
//
// Writes tmp/sandbox/seed.json (the cookie header, the owner's email and
// password, and the ids) and tmp/sandbox/cookies.txt (a curl cookie jar), then
// prints the ids. It refuses, before any request, a URL whose host is not
// localhost or whose port is 3100 (live).
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const LIVE_PORT = "3100";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_OUT = resolve(REPO_ROOT, "tmp/sandbox/seed.json");

export const USAGE =
  "usage: pnpm sandbox:seed --url http://localhost:<port> [--company <name>] [--lead <name>] [--out <file>]";

/** Returns the sandbox origin, or throws when the URL could reach live or another machine. */
export function checkSandboxUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`refusing: ${JSON.stringify(raw)} is not a URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`refusing: ${url.protocol} is not http or https`);
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(`refusing: host ${url.hostname} is not localhost; the seed runs against a local sandbox only`);
  }
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  if (port === LIVE_PORT) {
    throw new Error(`refusing: port ${LIVE_PORT} is the live app; start a sandbox with pnpm dev:once --data-dir ./tmp/sandbox`);
  }
  return url.origin;
}

export function parseArgs(argv) {
  const args = { company: "Sandbox Co", lead: "Chief of staff", out: DEFAULT_OUT };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const key = { "--url": "url", "--company": "company", "--lead": "lead", "--out": "out" }[flag];
    if (!key) throw new Error(`unknown argument ${flag}\n${USAGE}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${flag} needs a value\n${USAGE}`);
    args[key] = key === "out" ? resolve(value) : value;
    i += 1;
  }
  if (!args.url) throw new Error(`--url is required\n${USAGE}`);
  return args;
}

function cookiePairs(res) {
  return res.headers.getSetCookie().map((line) => line.split(";")[0]).filter((pair) => pair.includes("="));
}

/** Runs the four steps against the sandbox at `origin`; returns what seed.json holds. */
export async function seedSandbox({ url, company, lead, fetchImpl = fetch }) {
  const origin = checkSandboxUrl(url);
  const jar = new Map();

  async function call(method, path, body) {
    const headers = { origin, accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (jar.size > 0) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetchImpl(`${origin}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const pair of cookiePairs(res)) {
      const at = pair.indexOf("=");
      jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // Left null; the status check below reports the raw text.
    }
    return { status: res.status, json, text };
  }

  function expectOk(step, res) {
    if (res.status >= 200 && res.status < 300 && res.json) return res.json;
    throw new Error(`${step} failed: HTTP ${res.status} ${res.text.slice(0, 300)}`);
  }

  const health = expectOk("GET /api/health", await call("GET", "/api/health"));
  if (health.deploymentMode !== "authenticated") {
    throw new Error(
      `the sandbox runs ${health.deploymentMode ?? "an unknown mode"}, which has no owner sign-up. Start it with\n` +
        "  BETTER_AUTH_SECRET=<any random string> pnpm dev:once --data-dir ./tmp/sandbox --authenticated-private",
    );
  }
  if (health.bootstrapStatus !== "bootstrap_pending") {
    throw new Error(
      `the sandbox already has an owner (bootstrapStatus ${health.bootstrapStatus}); seed a fresh data dir`,
    );
  }

  const email = "owner@example.com";
  const password = `sandbox-${randomBytes(12).toString("hex")}`;
  const signUp = expectOk(
    "sign up",
    await call("POST", "/api/auth/sign-up/email", { email, password, name: "Sandbox Owner" }),
  );
  const userId = signUp.user?.id;
  if (!userId) throw new Error("sign up returned no user id");

  expectOk("claim the board", await call("POST", "/api/bootstrap/claim", {}));

  const createdCompany = expectOk("create company", await call("POST", "/api/companies", { name: company }));

  // The same request the onboarding wizard makes for the first agent.
  const hire = expectOk(
    "create lead agent",
    await call("POST", `/api/companies/${createdCompany.id}/agent-hires`, {
      name: lead,
      role: "general",
      adapterType: "claude_local",
      adapterConfig: {},
      onboardingFirstAgent: true,
    }),
  );
  if (hire.approval) {
    expectOk(
      "approve lead agent hire",
      await call("POST", `/api/approvals/${hire.approval.id}/approve`, { decisionNote: "Sandbox seed." }),
    );
  }
  const leadAgentId = hire.agent?.id;
  if (!leadAgentId) throw new Error("create lead agent returned no agent id");

  // Proves the saved session reads an owner-only route.
  expectOk(
    "read onboarding as the owner",
    await call("GET", `/api/companies/${createdCompany.id}/onboarding/me`),
  );

  return {
    url: origin,
    seededAt: new Date().toISOString(),
    owner: { userId, email, password },
    cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
    company: { id: createdCompany.id, name: createdCompany.name, issuePrefix: createdCompany.issuePrefix },
    leadAgent: { id: leadAgentId, name: hire.agent.name },
  };
}

/** A Netscape cookie jar so `curl -b <file>` sends the owner's session. */
export function curlCookieJar(seed) {
  const host = new URL(seed.url).hostname;
  const lines = ["# Netscape HTTP Cookie File", "# Written by pnpm sandbox:seed for a local sandbox only."];
  for (const pair of seed.cookie.split("; ").filter(Boolean)) {
    const at = pair.indexOf("=");
    lines.push([`#HttpOnly_${host}`, "FALSE", "/", "FALSE", "0", pair.slice(0, at), pair.slice(at + 1)].join("\t"));
  }
  return `${lines.join("\n")}\n`;
}

export async function main(argv = process.argv.slice(2), { fetchImpl = fetch, log = console.log } = {}) {
  const args = parseArgs(argv);
  checkSandboxUrl(args.url);
  const seed = await seedSandbox({ ...args, fetchImpl });
  mkdirSync(dirname(args.out), { recursive: true });
  writeFileSync(args.out, `${JSON.stringify(seed, null, 2)}\n`, { mode: 0o600 });
  const jarPath = resolve(dirname(args.out), "cookies.txt");
  writeFileSync(jarPath, curlCookieJar(seed), { mode: 0o600 });
  log(`seeded ${seed.url}`);
  log(`  owner       ${seed.owner.email} (${seed.owner.userId})`);
  log(`  company     ${seed.company.name} (${seed.company.id}, prefix ${seed.company.issuePrefix})`);
  log(`  lead agent  ${seed.leadAgent.name} (${seed.leadAgent.id})`);
  log(`  session     ${args.out} (cookie, password), ${jarPath} (curl jar)`);
  log(`  try         curl -b ${jarPath} -H 'origin: ${seed.url}' ${seed.url}/api/companies/${seed.company.id}/onboarding/me`);
  return seed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`sandbox:seed: ${err.message}`);
    process.exit(1);
  });
}
