// Ported in part from upstream paperclip #25881
// (oauth-callback-and-preview-security.test.ts). Our callbacks answer a missing
// state with a 400, not an HTML page, and we have no /p/:token previews, so the
// CSP is checked on the outcome page builder directly.
import { createHash } from "node:crypto";
import vm from "node:vm";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { errorHandler } from "../middleware/index.js";
import { createInviteRateLimiter } from "../services/invite-rate-limit.js";
import { buildStandaloneHtmlContentSecurityPolicy } from "../ui-content-security-policy.js";

const mockToolAccessSvc = vi.hoisted(() => ({
  peekOAuthState: vi.fn(),
  getConnection: vi.fn(),
  completeOAuthCallback: vi.fn(),
  completePaperclipCloudConnectorCallback: vi.fn(),
  completeVercelConnectCallback: vi.fn(),
  startOAuth: vi.fn(),
  startAuthorizationForAgent: vi.fn(),
}));

vi.mock("../services/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/index.js")>();
  return {
    ...actual,
    toolAccessService: () => mockToolAccessSvc,
    logActivity: vi.fn(async () => undefined),
  };
});

const companyId = "11111111-1111-4111-8111-111111111111";
const connectionId = "22222222-2222-4222-8222-222222222222";

function sha256Source(body: string): string {
  return `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`;
}

function parseCsp(policy: string): Map<string, string[]> {
  return new Map(
    policy
      .split(";")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const [name, ...sources] = entry.split(/\s+/);
        return [name!, sources];
      }),
  );
}

function boardActor(req: express.Request) {
  req.actor = {
    type: "board",
    userId: "user-1",
    source: "local_implicit",
    isInstanceAdmin: true,
    companyIds: [companyId],
  } as typeof req.actor;
}

describe("OAuth callback hardening (upstream #25881)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows only the outcome page's own inline script by SHA-256 hash, and the script still runs", async () => {
    const { connectionIntentOAuthOutcomeHtml } = await import("../routes/tool-access.js");
    const html = connectionIntentOAuthOutcomeHtml({
      interactionId: "int-1",
      issueId: null,
      outcome: "connected",
      openerOrigin: "https://acme.example",
    });
    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map((m) => m[1] ?? "");
    expect(scripts).toHaveLength(1);

    const csp = parseCsp(buildStandaloneHtmlContentSecurityPolicy(html));
    expect(csp.get("default-src")).toEqual(["'none'"]);
    expect(csp.get("script-src")).toEqual([sha256Source(scripts[0]!)]);
    expect(csp.get("style-src")).toEqual(["'none'"]);
    expect(csp.get("base-uri")).toEqual(["'none'"]);
    expect(csp.get("form-action")).toEqual(["'none'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]);

    const postMessage = vi.fn();
    const close = vi.fn();
    vm.runInNewContext(scripts[0]!, {
      window: { opener: { postMessage }, location: { origin: "https://acme.example", replace: vi.fn() }, close },
    });
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "paperclip.connection-intent.oauth", outcome: "connected" }),
      "https://acme.example",
    );
    expect(close).toHaveBeenCalledOnce();
  });

  it("rate limits OAuth callbacks per IP", async () => {
    const { toolAccessRoutes } = await import("../routes/tool-access.js");
    mockToolAccessSvc.peekOAuthState.mockResolvedValue(null);
    const limiter = createInviteRateLimiter({ maxRequests: 2, windowMs: 60_000, now: () => 1_700_000_000_000 });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      boardActor(req);
      next();
    });
    app.use("/api", toolAccessRoutes({} as never, { oauthCallbackRateLimiter: limiter }));
    app.use(errorHandler);

    const first = await request(app).get("/api/tools/oauth/callback").query({ state: "s1" }).expect(400);
    expect(first.headers["x-ratelimit-limit"]).toBe("2");
    expect(first.headers["x-ratelimit-remaining"]).toBe("1");

    const second = await request(app).get("/api/tools/vercel-connect/callback").query({ state: "s2" }).expect(400);
    expect(second.headers["x-ratelimit-remaining"]).toBe("0");

    const blocked = await request(app).get("/api/tools/oauth/cloud-connector/callback").query({ state: "s3" }).expect(429);
    expect(blocked.headers["retry-after"]).toBe("60");
    expect(mockToolAccessSvc.peekOAuthState).toHaveBeenCalledTimes(2);
  });

  it("gives a signed-out browser only a page that opens the phone app", async () => {
    const { toolAccessRoutes } = await import("../routes/tool-access.js");
    const app = express();
    app.use((req, _res, next) => {
      req.actor = { type: "none", source: "none" } as typeof req.actor;
      next();
    });
    app.use("/api", toolAccessRoutes({} as never, {}));
    app.use(errorHandler);

    const nasty = `c&"><script>alert(1)</script>`;
    const res = await request(app)
      .get("/api/tools/oauth/callback")
      .query({ state: "s1", code: nasty, error_description: "provider prose" })
      .expect(200);
    expect(res.text).not.toContain("<script");
    expect(res.text).not.toContain("provider prose");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(parseCsp(res.headers["content-security-policy"]!).get("default-src")).toEqual(["'none'"]);
    const link = new URL(res.text.match(/href="([^"]+)"/)![1]!.replaceAll("&amp;", "&"));
    expect(link.protocol).toBe("gsam:");
    expect(link.searchParams.get("code")).toBe(nasty);
    expect(mockToolAccessSvc.peekOAuthState).not.toHaveBeenCalled();
    expect(mockToolAccessSvc.completeOAuthCallback).not.toHaveBeenCalled();

    // Without a state there is nothing to finish.
    const bare = await request(app).get("/api/tools/oauth/callback");
    expect(bare.status).toBeGreaterThanOrEqual(401);
  });

  it("ignores untrusted returnTo origins on the agent start-authorization endpoint", async () => {
    const { toolAccessRoutes } = await import("../routes/tool-access.js");
    mockToolAccessSvc.startAuthorizationForAgent.mockResolvedValue({
      authorizationUrl: "https://provider.example/authorize?state=st-2",
    });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = {
        type: "agent",
        agentId: "33333333-3333-4333-8333-333333333333",
        companyId,
        runId: "44444444-4444-4444-8444-444444444444",
        source: "agent_jwt",
      } as typeof req.actor;
      next();
    });
    app.use("/api", toolAccessRoutes({} as never, { authPublicBaseUrl: "https://acme.example" }));
    app.use(errorHandler);

    await request(app)
      .post(`/api/agents/me/connections/${connectionId}/start-authorization`)
      .set("Host", "acme.example")
      .send({ subjectUserId: "user-1", returnTo: "https://evil.example/steal-agent-flow" })
      .expect(200);

    expect(mockToolAccessSvc.startAuthorizationForAgent).toHaveBeenCalledWith(
      expect.objectContaining({ returnTo: undefined }),
    );
  });
});
