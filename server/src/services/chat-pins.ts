import { and, asc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agentMemberships, agents, companies, issueParticipants, issues } from "@greatstone/db";
import { resolveDefaultChatAgent, TEAM_CHAT_ORIGIN_KIND, type ChatPins, type SidebarLayout } from "@greatstone/shared";
import { notFound } from "../errors.js";
import { resourceMembershipService } from "./resource-memberships.js";
import { sidebarPreferenceService } from "./sidebar-preferences.js";

type BoardActor = Parameters<ReturnType<typeof resourceMembershipService>["updateAgent"]>[0]["actor"];

const MAX_KEYS = 50;
const agentKey = (agentId: string) => `agent:${agentId}`;

/** Add or remove a key, newest last, keeping the list within the layout's limit. */
function toggleKey(list: readonly string[] | undefined, key: string, present: boolean): string[] {
  const rest = (list ?? []).filter((item) => item !== key);
  return present ? [...rest, key].slice(-MAX_KEYS) : rest;
}

/**
 * Pinned chats in Messages (GRE-9170), per person and per company. Agent chats
 * pin with the agent star; team chats with `pinnedChats` in the person's saved
 * layout. The company's default chat agent is pinned for everyone until they
 * unpin it, which `unpinnedChats` remembers.
 */
export function chatPinService(db: Db) {
  const layouts = sidebarPreferenceService(db);
  const memberships = resourceMembershipService(db);

  async function defaultAgentId(companyId: string): Promise<string | null> {
    const company = await db.query.companies.findFirst({
      where: eq(companies.id, companyId),
      columns: { defaultChatAgentId: true },
    });
    if (!company) throw notFound("Company not found");
    const rows = await db
      .select({ id: agents.id, name: agents.name, role: agents.role, status: agents.status, reportsTo: agents.reportsTo })
      .from(agents)
      .where(eq(agents.companyId, companyId));
    return resolveDefaultChatAgent(rows, company.defaultChatAgentId)?.agent.id ?? null;
  }

  async function saveLayout(userId: string, change: (layout: SidebarLayout) => SidebarLayout) {
    const current = await layouts.getLayout(userId);
    await layouts.upsertLayout(userId, change(current.layout));
  }

  return {
    /** The default agent first (unless unpinned), then starred agents in the order starred, then team chats. */
    async list(companyId: string, userId: string): Promise<ChatPins> {
      const defaultId = await defaultAgentId(companyId);
      const { layout } = await layouts.getLayout(userId);
      const starred = await db
        .select({ agentId: agentMemberships.agentId })
        .from(agentMemberships)
        .innerJoin(agents, eq(agents.id, agentMemberships.agentId))
        .where(and(
          eq(agentMemberships.companyId, companyId),
          eq(agentMemberships.userId, userId),
          isNotNull(agentMemberships.starredAt),
          ne(agents.status, "terminated"),
        ))
        .orderBy(asc(agentMemberships.starredAt));
      // The layout is per person, not per company: keep only this company's chats they are in.
      const chatIds = (layout.pinnedChats ?? []).map((key) => key.slice("chat:".length));
      const ownChats = chatIds.length
        ? await db
          .select({ id: issues.id })
          .from(issues)
          .innerJoin(issueParticipants, and(
            eq(issueParticipants.issueId, issues.id),
            eq(issueParticipants.principalType, "user"),
            eq(issueParticipants.principalId, userId),
          ))
          .where(and(eq(issues.companyId, companyId), eq(issues.originKind, TEAM_CHAT_ORIGIN_KIND), inArray(issues.id, chatIds)))
        : [];
      const own = new Set(ownChats.map((row) => row.id));

      const defaultKey = defaultId ? agentKey(defaultId) : null;
      const unpinned = new Set(layout.unpinnedChats ?? []);
      const keys = [
        ...(defaultKey && !unpinned.has(defaultKey) ? [defaultKey] : []),
        ...starred.map((row) => agentKey(row.agentId)),
        ...chatIds.filter((id) => own.has(id)).map((id) => `chat:${id}`),
      ];
      return { pinnedKeys: [...new Set(keys)], defaultKey };
    },

    async set(input: { companyId: string; userId: string; actor: BoardActor; key: string; pinned: boolean }): Promise<ChatPins> {
      const { companyId, userId, key, pinned } = input;
      const [kind, id] = key.split(":") as ["agent" | "chat", string];
      if (kind === "agent") {
        // updateAgent checks the agent is this company's and live.
        await memberships.updateAgent({ companyId, userId, agentId: id, starred: pinned, actor: input.actor });
        await saveLayout(userId, (layout) => ({ ...layout, unpinnedChats: toggleKey(layout.unpinnedChats, key, !pinned) }));
      } else {
        const [chat] = await db
          .select({ id: issues.id })
          .from(issues)
          .innerJoin(issueParticipants, and(
            eq(issueParticipants.issueId, issues.id),
            eq(issueParticipants.principalType, "user"),
            eq(issueParticipants.principalId, userId),
          ))
          .where(and(eq(issues.id, id), eq(issues.companyId, companyId), eq(issues.originKind, TEAM_CHAT_ORIGIN_KIND)));
        if (!chat) throw notFound("Chat not found");
        await saveLayout(userId, (layout) => ({ ...layout, pinnedChats: toggleKey(layout.pinnedChats, key, pinned) }));
      }
      return this.list(companyId, userId);
    },
  };
}
