// Tests for scripts/sandbox-seed.mjs (GRE-8840). The URL guard is checked with
// a fetch that records calls; the seed steps run against a stub server that
// answers the routes the real sandbox does. No real sandbox is started.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkSandboxUrl, main } from "./sandbox-seed.mjs";

function withDir(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "gs-sandbox-seed-"));
    try {
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

const quiet = () => {};

for (const url of [
  "http://localhost:3100",
  "http://127.0.0.1:3100/",
  "http://[::1]:3100",
  "http://example.com:4000",
  "http://192.168.1.20:4000",
  "http://localhost.example.com:4000",
  "ftp://localhost:4000",
  "not a url",
]) {
  test(`refuses ${url} before any request and writes nothing`, withDir(async (dir) => {
    const calls = [];
    const out = join(dir, "seed.json");
    await assert.rejects(
      main(["--url", url, "--out", out], { fetchImpl: async (...args) => { calls.push(args); throw new Error("no"); }, log: quiet }),
      /refusing/,
    );
    assert.equal(calls.length, 0);
    assert.equal(existsSync(out), false);
  }));
}

test("accepts loopback hosts on other ports", () => {
  assert.equal(checkSandboxUrl("http://localhost:43123/x"), "http://localhost:43123");
  assert.equal(checkSandboxUrl("http://127.0.0.1:3101"), "http://127.0.0.1:3101");
  assert.equal(checkSandboxUrl("http://[::1]:5000"), "http://[::1]:5000");
});

function stubSandbox({ deploymentMode = "authenticated", bootstrapStatus = "bootstrap_pending" } = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, cookie: req.headers.cookie ?? null, origin: req.headers.origin, body });
      const send = (status, json, headers = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(json));
      };
      const signedIn = req.headers.cookie === "paperclip-default.session_token=abc.def";
      const route = `${req.method} ${req.url}`;
      if (route === "GET /api/health") return send(200, { status: "ok", deploymentMode, bootstrapStatus });
      if (route === "POST /api/auth/sign-up/email") {
        return send(200, { user: { id: "user-1" } }, { "set-cookie": "paperclip-default.session_token=abc.def; Path=/; HttpOnly" });
      }
      if (!signedIn) return send(401, { error: "Board authentication required" });
      if (route === "POST /api/bootstrap/claim") return send(200, { claimed: true, userId: "user-1" });
      if (route === "POST /api/companies") return send(201, { id: "co-1", name: JSON.parse(body).name, issuePrefix: "SAN" });
      if (route === "POST /api/companies/co-1/agent-hires") {
        return send(201, { agent: { id: "agent-1", name: JSON.parse(body).name }, approval: null });
      }
      if (route === "GET /api/companies/co-1/onboarding/me") return send(200, { done: 0, total: 12 });
      return send(404, { error: "API route not found" });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

test("signs up, claims, creates the company and lead, and saves the owner session", withDir(async (dir) => {
  const { server, seen, url } = await stubSandbox();
  try {
    const out = join(dir, "seed.json");
    await main(["--url", url, "--company", "Acme", "--lead", "Everest", "--out", out], { log: quiet });
    assert.deepEqual(seen.map((r) => `${r.method} ${r.url}`), [
      "GET /api/health",
      "POST /api/auth/sign-up/email",
      "POST /api/bootstrap/claim",
      "POST /api/companies",
      "POST /api/companies/co-1/agent-hires",
      "GET /api/companies/co-1/onboarding/me",
    ]);
    assert.ok(seen.every((r) => r.origin === url));
    const seed = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(seed.cookie, "paperclip-default.session_token=abc.def");
    assert.equal(seed.owner.userId, "user-1");
    assert.deepEqual(seed.company, { id: "co-1", name: "Acme", issuePrefix: "SAN" });
    assert.deepEqual(seed.leadAgent, { id: "agent-1", name: "Everest" });
    const jar = readFileSync(join(dir, "cookies.txt"), "utf8");
    assert.match(jar, /#HttpOnly_127\.0\.0\.1\tFALSE\t\/\tFALSE\t0\tpaperclip-default\.session_token\tabc\.def/);
  } finally {
    server.close();
  }
}));

test("stops with a start hint when the sandbox runs local_trusted", withDir(async (dir) => {
  const { server, seen, url } = await stubSandbox({ deploymentMode: "local_trusted", bootstrapStatus: "ready" });
  try {
    const out = join(dir, "seed.json");
    await assert.rejects(main(["--url", url, "--out", out], { log: quiet }), /--authenticated-private/);
    assert.equal(seen.length, 1);
    assert.equal(existsSync(out), false);
  } finally {
    server.close();
  }
}));

test("stops when the sandbox already has an owner", withDir(async (dir) => {
  const { server, seen, url } = await stubSandbox({ bootstrapStatus: "ready" });
  try {
    await assert.rejects(main(["--url", url, "--out", join(dir, "seed.json")], { log: quiet }), /already has an owner/);
    assert.equal(seen.length, 1);
  } finally {
    server.close();
  }
}));
