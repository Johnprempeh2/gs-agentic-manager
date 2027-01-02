import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  agents, authUsers, companies, companyMemberships, createDb, documents, issueComments, issueDocuments, issues,
} from "@greatstone/db";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { issueRoutes } from "../routes/issues.js";
import { agentRoutes } from "../routes/agents.js";
import { actorMiddleware } from "../middleware/auth.js";
import { errorHandler } from "../middleware/index.js";
import { boardAuthService } from "../services/board-auth.js";
import { runVoiceTool } from "../services/voice-calls/tools.js";

/** A bulk change that moved `updatedAt` on every task, as on 23 December. */
const BULK_CHANGE = new Date("2026-12-31T08:00:43.503Z");

describe("client news on a voice call (GRE-10670)", () => {
  let temporary: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let server: Server;
  let baseUrl: string;
  let companyId: string;
  let agentId: string;
  let issueNumber = 0;
  let fixtureNumber = 0;

  beforeAll(async () => {
    temporary = await startEmbeddedPostgresTestDatabase("voice-call-latest-news-");
    db = createDb(temporary.connectionString);
    const app = express();
    app.use(express.json());
    app.use(actorMiddleware(db, { deploymentMode: "authenticated", resolveSession: async () => null }));
    app.use("/api", agentRoutes(db));
    app.use("/api", issueRoutes(db, {} as never));
    app.use(errorHandler);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 90_000);
  afterAll(async () => {
    await new Promise((resolve) => server ? server.close(resolve) : resolve(undefined));
    await temporary?.cleanup();
  });
  beforeEach(async () => {
    ({ companyId, agentId } = await createCompany());
  });

  async function createCompany() {
    const company = { companyId: randomUUID(), agentId: randomUUID() };
    await db.insert(companies).values({ id: company.companyId, name: "News fixture", issuePrefix: `NW${++fixtureNumber}` });
    await db.insert(agents).values({
      id: company.agentId, companyId: company.companyId, name: "Everest", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, status: "active",
    });
    return company;
  }

  async function createIssue(values: Partial<typeof issues.$inferInsert>) {
    const id = randomUUID();
    const number = ++issueNumber;
    await db.insert(issues).values({
      id, companyId, title: "Task", issueNumber: number, identifier: `NEWS-${number}`, status: "todo",
      createdAt: new Date("2026-10-01T09:00:00Z"), updatedAt: BULK_CHANGE, ...values,
    });
    return { id, key: `NEWS-${number}` };
  }

  async function comment(issueId: string, body: string, at: string, values: Partial<typeof issueComments.$inferInsert> = {}) {
    await db.insert(issueComments).values({ companyId, issueId, body, authorAgentId: agentId, createdAt: new Date(at), updatedAt: new Date(at), ...values });
  }

  /** Runs the tool as a call does: over HTTP, with a board key made for this person. */
  async function callAs(role: "owner" | "member", tool: string, input: Record<string, unknown>, userId = `user-${randomUUID()}`) {
    await db.insert(authUsers).values({
      id: userId, name: "Caller", email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date(),
    }).onConflictDoNothing();
    await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: userId, status: "active", membershipRole: role });
    const key = await boardAuthService(db).createNamedBoardApiKey({ userId, name: "Voice call", expiresAt: new Date(Date.now() + 60_000) });
    const result = await runVoiceTool(tool, input, { baseUrl, token: key.token, companyId, agentId, agentName: "Everest" });
    expect(result.isError, result.text).toBe(false);
    return JSON.parse(result.text);
  }

  it("puts the open task with the newer comment first, and dates the closed one by when it closed", async () => {
    const closed = await createIssue({ title: "Northwind: wait for the kick-off date", status: "done", completedAt: new Date("2026-11-01T21:12:29Z") });
    await comment(closed.id, "Kick-off agreed. This wait is closed.", "2026-11-01T21:12:20Z");
    const quiet = await createIssue({ title: "Northwind records and maps" });
    await comment(quiet.id, "Re-planned.", "2026-11-22T15:14:00Z");
    // Updated before the bulk change, so the change date alone would rank it last.
    const open = await createIssue({ title: "Northwind findings and playback", updatedAt: new Date("2026-12-30T14:15:34Z") });
    await comment(open.id, "We met the client on 30 December.", "2026-12-30T14:15:34Z");
    await comment(open.id, "This run uses another workspace.", "2026-12-30T14:15:35Z", { authorAgentId: null, authorType: "system" });

    const news = await callAs("owner", "latest_news", { subject: "Northwind" });

    expect(Object.keys(news)[0]).toBe("open");
    expect(news.open.map((task: { key: string }) => task.key)).toEqual([open.key, quiet.key]);
    expect(news.open[0].news).toEqual([
      { at: "2026-12-30T14:15:34.000Z", what: "comment", from: "Everest", text: "We met the client on 30 December." },
    ]);
    expect(news.closed).toEqual([expect.objectContaining({ key: closed.key, status: "done", completed: "2026-11-01T21:12:29.000Z" })]);
    expect(JSON.stringify(news)).not.toContain(BULK_CHANGE.toISOString());
  });

  it("finds the newest closed news behind a large bulk change", async () => {
    for (let index = 0; index < 20; index += 1) {
      await createIssue({ title: `Northwind step ${index}`, status: "done", completedAt: new Date("2026-10-10T09:00:00Z") });
    }
    const latest = await createIssue({
      title: "Scope for Northwind", status: "done", completedAt: new Date("2026-12-17T09:07:06Z"), updatedAt: new Date("2026-12-17T09:09:00Z"),
    });
    const news = await callAs("owner", "latest_news", { subject: "Northwind" });
    expect(news.closed[0]).toMatchObject({ key: latest.key, completed: "2026-12-17T09:07:06.000Z" });
  });

  it("gives document changes their own date, and lists other open tasks that name the subject", async () => {
    const open = await createIssue({ title: "Northwind plan" });
    const documentId = randomUUID();
    await db.insert(documents).values({
      id: documentId, companyId, title: "Investigation plan", latestBody: "Plan", createdAt: new Date("2026-12-01T09:00:00Z"), updatedAt: new Date("2026-12-28T10:00:00Z"),
    });
    await db.insert(issueDocuments).values({ companyId, issueId: open.id, documentId, key: "plan" });
    const other = await createIssue({ title: "Weekly catch-up" });
    await comment(other.id, "Northwind signed the order.", "2026-12-29T10:00:00Z");
    await comment(other.id, "Lunch is at noon.", "2026-12-30T10:00:00Z");

    const news = await callAs("owner", "latest_news", { subject: "Northwind" });

    expect(news.open[0].news).toEqual([{ at: "2026-12-28T10:00:00.000Z", what: "document changed", text: "Investigation plan" }]);
    expect(news.mentions).toEqual([expect.objectContaining({
      key: other.key, news: [expect.objectContaining({ at: "2026-12-29T10:00:00.000Z", text: "Northwind signed the order." })],
    })]);
  });

  it("returns only what the caller may see", async () => {
    const foreign = await createCompany();
    await createIssue({ companyId: foreign.companyId, title: "Northwind in another organisation" });
    const chatOwner = `user-${randomUUID()}`;
    const chat = await createIssue({ title: "A private chat", status: "in_review", assigneeAgentId: agentId, conversationAgentId: agentId, conversationUserId: chatOwner, conversationState: "active" });
    await comment(chat.id, "Northwind may be sold, keep this private.", "2026-12-30T10:00:00Z");

    expect(await callAs("member", "latest_news", { subject: "Northwind" })).toEqual({ open: [], mentions: [], closed: [] });
    expect((await callAs("member", "latest_news", { subject: "Northwind" }, chatOwner)).mentions).toEqual([expect.objectContaining({ key: chat.key })]);
  });

  it("search_gsam gives a closed task its completion date and no change date", async () => {
    const closed = await createIssue({ title: "Northwind kick-off", status: "done", completedAt: new Date("2026-11-01T21:12:29Z") });
    const open = await createIssue({ title: "Northwind playback" });
    const results = await callAs("owner", "search_gsam", { query: "Northwind" });
    expect(results).toHaveLength(2);
    expect(results.find((result: { key: string }) => result.key === closed.key).completed).toBe("2026-11-01T21:12:29.000Z");
    expect(results.find((result: { key: string }) => result.key === open.key)).not.toHaveProperty("completed");
    for (const result of results) expect(result).not.toHaveProperty("updated");
  });
});
