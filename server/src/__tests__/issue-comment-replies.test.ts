import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { sql } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  activityLog,
  assets,
  companies,
  closeRegisteredClients,
  companyMemberships,
  createDb,
  issueAttachments,
  issueComments,
  issueReferenceMentions,
  issues,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { issueRoutes } from "../routes/issues.js";
import { buildPaperclipWakePayload } from "../services/heartbeat.js";
import { issueService } from "../services/issues.js";
import type { StorageService } from "../storage/types.js";

const externalTestDatabaseUrl = process.env.GSAM_TEST_DATABASE_URL;
const embeddedPostgresSupport = externalTestDatabaseUrl
  ? { supported: true }
  : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported
  ? describe.sequential
  : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres chat reply tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("chat reply to a specific message", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<
    ReturnType<typeof startEmbeddedPostgresTestDatabase>
  > | null = null;

  beforeAll(async () => {
    if (externalTestDatabaseUrl) {
      db = createDb(externalTestDatabaseUrl);
    } else {
      tempDb = await startEmbeddedPostgresTestDatabase(
        "paperclip-comment-replies-",
      );
      db = createDb(tempDb.connectionString);
    }
    await db.execute(sql.raw("CREATE EXTENSION IF NOT EXISTS pg_trgm"));
  });

  afterEach(async () => {
    await db.delete(issueReferenceMentions);
    await db.delete(issueAttachments);
    await db.delete(issueComments);
    await db.delete(assets);
    await db.delete(issues);
    await db.delete(activityLog);
    await db.delete(companyMemberships);
    await db.delete(companies);
  });

  afterAll(async () => {
    if (externalTestDatabaseUrl) {
      await closeRegisteredClients(externalTestDatabaseUrl);
    }
    await tempDb?.cleanup();
  });

  async function seedIssue(existing?: { companyId: string }) {
    const companyId = existing?.companyId ?? randomUUID();
    const issueId = randomUUID();
    if (!existing) {
    await db.insert(companies).values({
      id: companyId,
      name: "Comment Redaction Co",
      issuePrefix: `R${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    }
    await db.insert(issues).values({
      id: issueId,
      companyId,
      identifier: `RED-${issueId.slice(0, 4)}`,
      title: "Deleted comment redaction",
      status: "todo",
      priority: "medium",
    });
    if (!existing) await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: "board-user-1",
      status: "active",
      membershipRole: "owner",
      updatedAt: new Date(),
    });
    return { companyId, issueId };
  }

  function createApp(companyId: string) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = {
        type: "board",
        userId: "board-user-1",
        companyIds: [companyId],
        memberships: [{ companyId, membershipRole: "owner", status: "active" }],
        source: "cloud_tenant",
        // cloud_tenant actors are never instance admins — reads flow through
        // the active company membership seeded in seedIssue().
        isInstanceAdmin: false,
      };
      next();
    });
    const storage: StorageService = {
      provider: "local_disk",
      putFile: vi.fn(async () => {
        throw new Error("Unexpected storage.putFile call");
      }),
      getObject: vi.fn(async () => {
        throw new Error("Unexpected storage.getObject call");
      }),
      headObject: vi.fn(async () => ({ exists: false })),
      deleteObject: vi.fn(async () => undefined),
    };
    app.use("/api", issueRoutes(db, storage));
    app.use(errorHandler);
    return app;
  }

  async function post(app: express.Express, issueId: string, body: string, replyToCommentId?: string) {
    const res = await request(app)
      .post(`/api/issues/${issueId}/comments`)
      .send({ body, ...(replyToCommentId ? { replyToCommentId } : {}) });
    expect(res.status).toBe(201);
    return res.body as { id: string; replyToCommentId: string | null; replyTo: unknown };
  }

  it("keeps the link and shows the quote on reload and in the wake", async () => {
    const { companyId, issueId } = await seedIssue();
    const app = createApp(companyId);
    const quoted = await post(app, issueId, "The first draft is ready.\nTake a look.");
    const reply = await post(app, issueId, "What did you mean by this?", quoted.id);
    expect(reply.replyToCommentId).toBe(quoted.id);
    expect(reply.replyTo).toMatchObject({ commentId: quoted.id, excerpt: "The first draft is ready. Take a look." });

    const reloaded = await request(app).get(`/api/issues/${issueId}/comments`);
    expect(reloaded.status).toBe(200);
    const saved = (reloaded.body as Array<{ id: string; replyTo: unknown }>).find((c) => c.id === reply.id);
    expect(saved?.replyTo).toMatchObject({ commentId: quoted.id, authorType: "user", authorUserId: "board-user-1" });

    const wake = await buildPaperclipWakePayload({
      db,
      companyId,
      contextSnapshot: { issueId, wakeCommentIds: [reply.id], wakeReason: "issue_commented" },
    });
    expect(wake?.comments[0]).toMatchObject({ replyTo: { excerpt: "The first draft is ready. Take a look." } });
  });

  it("saves a plain message when the quoted message is gone or in another chat", async () => {
    const { companyId, issueId } = await seedIssue();
    const other = await seedIssue({ companyId });
    const app = createApp(companyId);
    const elsewhere = await post(app, other.issueId, "In another chat");
    const removed = await post(app, issueId, "Removed later");
    await db.update(issueComments).set({ deletedAt: new Date() }).where(sql`${issueComments.id} = ${removed.id}`);

    for (const target of [elsewhere.id, removed.id, randomUUID()]) {
      const reply = await post(app, issueId, `Reply to ${target}`, target);
      expect(reply.replyToCommentId).toBeNull();
      expect(reply.replyTo).toBeNull();
    }

    // A quoted message removed after the reply drops the quote, not the reply.
    const kept = await post(app, issueId, "Kept message");
    const reply = await post(app, issueId, "Reply to kept", kept.id);
    await db.update(issueComments).set({ deletedAt: new Date() }).where(sql`${issueComments.id} = ${kept.id}`);
    const reloaded = await request(app).get(`/api/issues/${issueId}/comments`);
    const saved = (reloaded.body as Array<{ id: string; replyTo: unknown }>).find((c) => c.id === reply.id);
    expect(saved?.replyTo).toBeNull();
  });
});
