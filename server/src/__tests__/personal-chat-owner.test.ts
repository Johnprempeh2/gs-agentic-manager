import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { agents, authUsers, issues } from "@greatstone/db";
import { privateChatViewerUserId } from "../routes/authz.js";
import {
  describeEmbeddedPostgres,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

// GRE-8949: a personal chat with an agent belongs to one person.
describeEmbeddedPostgres("personal agent chat owner", () => {
  const ctx = useEmbeddedPostgres("gsam-personal-chat-owner-");

  async function addUser(name: string, id = `user-${randomUUID().slice(0, 8)}`) {
    await ctx.db.insert(authUsers).values({ id, name, email: `${id}@test.local`, createdAt: new Date(), updatedAt: new Date() })
      .onConflictDoNothing();
    return id;
  }

  it("backfill names the owner in untouched chat titles and changes nothing else", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "ChatOwnerBackfill");
    const [everest] = await ctx.db.insert(agents).values({
      companyId, name: "Everest", role: "ceo", status: "idle", adapterType: "process",
      adapterConfig: {}, runtimeConfig: {}, permissions: {},
    }).returning();
    const john = await addUser("John Example");
    const ben = await addUser("Ben");
    const nameless = await addUser("");
    const local = await addUser("Local Board", "local-board");
    const chat = async (userId: string, title: string) => (await ctx.db.insert(issues).values({
      companyId, title, status: "in_review", priority: "medium", conversationAgentId: everest!.id, conversationUserId: userId,
      assigneeAgentId: everest!.id, conversationState: "waiting",
    }).returning())[0]!;
    const johns = await chat(john, "Chat with Everest");
    const bens = await chat(ben, "Chat with Everest");
    const renamed = await chat(await addUser("Ana"), "Pricing ideas");
    const unnamed = await chat(nameless, "Chat with Everest");
    const localChat = await chat(local, "Chat with Everest");
    const [task] = await ctx.db.insert(issues).values({ companyId, title: "Chat with Everest", status: "todo", priority: "medium" }).returning();

    const migration = await readFile(
      new URL("../../../packages/db/src/migrations/0444_personal_agent_chat_owner.sql", import.meta.url),
      "utf8",
    );
    await ctx.db.execute(sql.raw(migration));
    await ctx.db.execute(sql.raw(migration)); // safe to run twice

    const titleOf = async (id: string) => (await ctx.db.select({ title: issues.title }).from(issues).where(eq(issues.id, id)))[0]!.title;
    expect(await titleOf(johns.id)).toBe("John's chat with Everest");
    expect(await titleOf(bens.id)).toBe("Ben's chat with Everest");
    expect(await titleOf(renamed.id)).toBe("Pricing ideas");
    expect(await titleOf(unnamed.id)).toBe("Chat with Everest");
    expect(await titleOf(localChat.id)).toBe("Chat with Everest");
    expect(await titleOf(task!.id)).toBe("Chat with Everest");
    // Owners were already recorded and stay as they were.
    const [after] = await ctx.db.select().from(issues).where(eq(issues.id, bens.id));
    expect(after!.conversationUserId).toBe(ben);
  });
});

describe("who may read a personal chat (GRE-8949)", () => {
  const board = (role: string, extra: Record<string, unknown> = {}) => ({
    actor: {
      type: "board", source: "session", userId: "u-1", companyIds: ["c1"],
      memberships: [{ companyId: "c1", membershipRole: role, status: "active" }], ...extra,
    },
  }) as never;

  it("lets company owners, admins and instance admins read every chat", () => {
    expect(privateChatViewerUserId(board("owner"), "c1")).toBeNull();
    expect(privateChatViewerUserId(board("admin"), "c1")).toBeNull();
    expect(privateChatViewerUserId(board("operator", { isInstanceAdmin: true }), "c1")).toBeNull();
  });

  it("limits other members to their own chats", () => {
    expect(privateChatViewerUserId(board("operator"), "c1")).toBe("u-1");
    expect(privateChatViewerUserId(board("viewer"), "c1")).toBe("u-1");
    // An admin elsewhere is not an admin here.
    expect(privateChatViewerUserId(board("admin"), "c2")).toBe("u-1");
  });

  it("follows the person an agent acts for", () => {
    const forPerson = (role: string) => ({
      actor: {
        type: "agent", agentId: "a1", onBehalfOfUserId: "u-2",
        onBehalfOfMemberships: [{ companyId: "c1", membershipRole: role, status: "active" }],
      },
    }) as never;
    expect(privateChatViewerUserId(forPerson("operator"), "c1")).toBe("u-2");
    expect(privateChatViewerUserId(forPerson("admin"), "c1")).toBeNull();
  });

  it("leaves the local board and system actors unrestricted", () => {
    const local = { actor: { type: "board", source: "local_implicit", userId: "local-board" } } as never;
    expect(privateChatViewerUserId(local, "c1")).toBeNull();
    const agent = { actor: { type: "agent", agentId: "a1" } } as never;
    expect(privateChatViewerUserId(agent, "c1")).toBeNull();
  });
});
