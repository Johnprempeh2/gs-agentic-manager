import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import request from "supertest";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import {
  agents,
  authUsers,
  chats,
  companyMemberships,
  issueComments,
  issueThreadInteractions,
  issues,
  type Db,
} from "@greatstone/db";
import { chatRoutes } from "../routes/chats.js";
import { issueRoutes } from "../routes/issues.js";
import { errorHandler } from "../middleware/index.js";
import { ensureHumanRoleDefaultGrants } from "../services/principal-access-compatibility.js";
import {
  describeEmbeddedPostgres,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

// GRE-8959: a chat becomes its own record, step 1 (chat layer on top).
describeEmbeddedPostgres("chat records", () => {
  const ctx = useEmbeddedPostgres("gsam-chats-");

  const migration = () => readFile(
    new URL("../../../packages/db/src/migrations/0445_chats_layer.sql", import.meta.url),
    "utf8",
  );
  const statements = async () => (await migration()).split("--> statement-breakpoint").map((part) => part.trim());

  async function addUser(name: string) {
    const id = `user-${randomUUID().slice(0, 8)}`;
    await ctx.db.insert(authUsers).values({ id, name, email: `${id}@test.local`, createdAt: new Date(), updatedAt: new Date() });
    return id;
  }

  async function seed(db: Db) {
    const { companyId, userId: john } = await seedCompanyWithBoardAccess(db, "Chats");
    const [everest] = await db.insert(agents).values({
      companyId, name: "Everest", role: "ceo", status: "idle", adapterType: "process",
      adapterConfig: {}, runtimeConfig: {}, permissions: {},
    }).returning();
    await db.insert(authUsers).values({ id: john, name: "John Example", email: `${john}@test.local`, createdAt: new Date(), updatedAt: new Date() });
    const chatIssue = async (userId: string, extra: Partial<typeof issues.$inferInsert> = {}) => (await db.insert(issues).values({
      companyId, title: "Chat with Everest", status: "in_review", priority: "medium", conversationAgentId: everest!.id,
      conversationUserId: userId, assigneeAgentId: everest!.id, conversationState: "waiting", ...extra,
    }).returning())[0]!;
    return { companyId, john, everest: everest!, chatIssue };
  }

  it("backfills exactly one chat per chat issue, and the down migration removes only the chats", async () => {
    const { companyId, everest, chatIssue } = await seed(ctx.db);
    const ben = await addUser("Ben");
    const ana = await addUser("Ana");
    const bens = await chatIssue(ben, { title: "Ben's chat with Everest" });
    const board = await chatIssue(ana, { originKind: "strategy_board_question" });
    const closed = await chatIssue(await addUser("Kofi"), { hiddenAt: new Date("2026-12-01T00:00:00Z") });
    const [task] = await ctx.db.insert(issues).values({ companyId, title: "Ship it", status: "todo", priority: "medium" }).returning();
    await ctx.db.insert(issueComments).values({ companyId, issueId: bens.id, authorUserId: ben, body: "Hello", createdAt: new Date("2026-12-10T09:00:00Z") });
    const before = await ctx.db.select().from(issues).where(eq(issues.companyId, companyId));

    // Rows as they were before 0445: none. Then the backfill, twice.
    await ctx.db.delete(chats).where(eq(chats.companyId, companyId));
    const backfill = (await statements()).find((part) => part.includes('INSERT INTO "chats"') && part.includes('FROM "issues" i'))!;
    await ctx.db.execute(sql.raw(backfill));
    await ctx.db.execute(sql.raw(backfill)); // safe to run twice

    const rows = await ctx.db.select().from(chats).where(eq(chats.companyId, companyId));
    expect(rows.map((row) => row.issueId).sort()).toEqual([bens.id, board.id, closed.id].sort());
    const byIssue = new Map(rows.map((row) => [row.issueId, row]));
    expect(byIssue.get(bens.id)).toMatchObject({ kind: "personal", ownerUserId: ben, agentId: everest.id, archivedAt: null });
    expect(byIssue.get(bens.id)!.lastMessageAt?.toISOString()).toBe("2026-12-10T09:00:00.000Z");
    expect(byIssue.get(board.id)!.kind).toBe("board_question");
    expect(byIssue.get(closed.id)!.archivedAt?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(byIssue.has(task!.id)).toBe(false);
    // The backfill changes no chat issue.
    expect(await ctx.db.select().from(issues).where(eq(issues.companyId, companyId))).toEqual(before);

    // The rollback in the migration's header drops the chats and nothing else.
    const rollback = (await migration()).split("\n")
      .filter((line) => line.startsWith("--   DROP "))
      .map((line) => line.slice(4))
      .join("\n");
    await ctx.db.transaction(async (tx) => {
      await tx.execute(sql.raw(rollback));
      const [{ exists }] = (await tx.execute(sql`select to_regclass('public.chats') is not null as exists`)) as unknown as [{ exists: boolean }];
      expect(exists).toBe(false);
      expect(await tx.select().from(issues).where(eq(issues.companyId, companyId))).toEqual(before);
      tx.rollback();
    }).catch((error: Error) => {
      if (!/rollback/i.test(error.message)) throw error;
    });
  });

  it("gives every new chat issue its chat, and a new message moves it up and brings it back", async () => {
    const { companyId, chatIssue } = await seed(ctx.db);
    const issue = await chatIssue(await addUser("Ben"));
    const [row] = await ctx.db.select().from(chats).where(eq(chats.issueId, issue.id));
    expect(row).toMatchObject({ companyId, kind: "personal", lastMessageAt: null, archivedAt: null });

    await ctx.db.update(chats).set({ archivedAt: new Date() }).where(eq(chats.id, row!.id));
    await ctx.db.insert(issueComments).values({ companyId, issueId: issue.id, authorAgentId: issue.conversationAgentId, body: "Done." });
    const [after] = await ctx.db.select().from(chats).where(eq(chats.id, row!.id));
    expect(after!.archivedAt).toBeNull();
    expect(after!.lastMessageAt).not.toBeNull();

    // A task is not a chat.
    const [task] = await ctx.db.insert(issues).values({ companyId, title: "Task", status: "todo", priority: "medium" }).returning();
    expect(await ctx.db.select().from(chats).where(eq(chats.issueId, task!.id))).toHaveLength(0);
  });

  it("names the owner, keeps admins read-only and lets only the owner archive, without touching cards", async () => {
    const { companyId, john, everest, chatIssue } = await seed(ctx.db);
    const ben = await addUser("Ben Example");
    const ana = await addUser("Ana");
    for (const [userId, role] of [[ben, "operator"], [ana, "operator"]] as const) {
      await ctx.db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: userId, status: "active", membershipRole: role });
      await ensureHumanRoleDefaultGrants(ctx.db, { companyId, principalId: userId, membershipRole: role, grantedByUserId: null });
    }
    const roles = new Map([[john, "owner"], [ben, "operator"], [ana, "operator"]]);
    const appFor = (userId: string) => {
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.actor = {
          type: "board", source: "session", userId, companyIds: [companyId], isInstanceAdmin: false,
          memberships: [{ companyId, membershipRole: roles.get(userId)!, status: "active" }],
        } as never;
        next();
      });
      app.use("/api", chatRoutes(ctx.db));
      app.use("/api", issueRoutes(ctx.db, { provider: "local_disk" } as never));
      app.use(errorHandler);
      return app;
    };
    const issue = await chatIssue(ben, { title: "Ben's chat with Everest" });
    const [chat] = await ctx.db.select().from(chats).where(eq(chats.issueId, issue.id));
    const [card] = await ctx.db.insert(issueThreadInteractions).values({
      companyId, issueId: issue.id, kind: "request_confirmation", status: "pending",
      continuationPolicy: "none", payload: { version: 1, prompt: "Go ahead?" },
    }).returning();
    const owner = appFor(ben);
    const admin = appFor(john);
    const listed = async () =>
      (await request(owner).get(`/api/companies/${companyId}/chats`)).body.map((row: { chatId: string }) => row.chatId);

    // The owner reads "Your chat with Everest"; the chat resolves to its issue.
    const own = await request(owner).get(`/api/chats/${chat!.id}`);
    expect(own.status).toBe(200);
    expect(own.body.chat).toMatchObject({ title: "Your chat with Everest", access: "owner", issueId: issue.id, agentId: everest.id });
    expect(own.body.issue.id).toBe(issue.id);

    // A company owner reads "Ben's chat with Everest", read only: no write path.
    const looking = await request(admin).get(`/api/chats/${chat!.id}`);
    expect(looking.status).toBe(200);
    expect(looking.body.chat).toMatchObject({ title: "Ben's chat with Everest", access: "reader" });
    const archiveByAdmin = await request(admin).patch(`/api/chats/${chat!.id}`).send({ archived: true });
    expect(archiveByAdmin.status).toBe(403);
    expect(archiveByAdmin.body.details?.code).toBe("chat_owner_only");
    const postByAdmin = await request(admin).post(`/api/issues/${issue.id}/comments`).send({ body: "Hi", clientRequestId: randomUUID() });
    expect(postByAdmin.status).toBe(403);
    expect(postByAdmin.body.details?.code).toBe("chat_owner_only");

    // Another member cannot tell the chat exists; nor can a bad id.
    expect((await request(appFor(ana)).get(`/api/chats/${chat!.id}`)).status).toBe(404);
    expect((await request(appFor(ana)).patch(`/api/chats/${chat!.id}`).send({ archived: true })).status).toBe(404);
    expect((await request(owner).get(`/api/chats/${randomUUID()}`)).status).toBe(404);
    expect((await request(owner).get("/api/chats/not-a-chat")).status).toBe(404);

    // The owner archives: the chat leaves their list, its card stays open.
    expect(await listed()).toContain(chat!.id);
    const archived = await request(owner).patch(`/api/chats/${chat!.id}`).send({ archived: true });
    expect(archived.status).toBe(200);
    expect(archived.body.chat.archivedAt).not.toBeNull();
    expect(await listed()).not.toContain(chat!.id);
    const [stillOpen] = await ctx.db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, card!.id));
    expect(stillOpen!.status).toBe("pending");
    const [unchanged] = await ctx.db.select().from(issues).where(eq(issues.id, issue.id));
    expect(unchanged!.status).toBe("in_review");
    expect(unchanged!.hiddenAt).toBeNull();

    // Bringing it back is the owner's too.
    const back = await request(owner).patch(`/api/chats/${chat!.id}`).send({ archived: false });
    expect(back.status).toBe(200);
    expect(back.body.chat.archivedAt).toBeNull();
    expect(await listed()).toContain(chat!.id);
    expect((await request(owner).patch(`/api/chats/${chat!.id}`).send({ archived: "yes" })).status).toBe(400);
  });
});
