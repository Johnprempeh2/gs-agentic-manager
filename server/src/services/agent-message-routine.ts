import { and, eq, ne } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agents, companies, routines } from "@greatstone/db";
import { resolveExecutives } from "./agent-messages.js";
import { isEntitled } from "./entitlements.js";
import { routineService } from "./routines.js";

/**
 * Marks the lead agent's "Keep people posted" routine, so a second call finds
 * it instead of making a copy. An archived one counts as found: archiving it
 * is how an owner turns these messages off, and a restart must not undo that.
 */
export const AGENT_MESSAGE_ROUTINE_ORIGIN_KIND = "agent_message_round";

/**
 * Three times a day (John, 6 Dec 2026) the lead agent (Everest) checks what
 * changed for each person and messages them, and each morning it also brings
 * one idea for reaching a goal: a quicker or different route they may not have
 * thought of.
 */
export const AGENT_MESSAGE_ROUTINE_TEMPLATE = {
  title: "Keep people posted",
  cronExpression: "30 8,13,17 * * *",
  timezone: "Europe/London",
  triggerLabel: "08:30, 13:00 and 17:30",
  description: [
    "You may message people first. Do it now for each person who needs to hear from you, and send nothing to anyone who does not.",
    "",
    "1. List the people you may message: `GET /api/agents/me/messages/people`.",
    "2. For each person, before you write:",
    "   - Read your last messages with them: `GET /api/agents/me/messages/chats?userId=<userId>`, then `GET /api/issues/<issueId>/comments?order=desc&limit=20` on the direct chat. Do not repeat what you already told them, and follow what they asked for (\"tell me about new leads\", \"stop sending build failures\").",
    "   - Find what changed for them since your last message: decisions and approvals waiting on them, work ready for their review, work they asked for that finished, things blocked on them, client deals that moved.",
    "3. If something changed, send ONE message: `POST /api/agents/me/messages` with `userId`, `body`, `priority` and `subjectKey` `round-<YYYY-MM-DD>-<HH>`. Lead with what needs them, then what moved. Use `urgent` only for a decision blocking work, a client waiting, or something broken.",
    "   For each approval waiting on them (`GET /api/companies/{companyId}/approvals?status=pending`) that you have not sent yet, send it as its own message with `approvalId` set and `subjectKey` `approval-<approvalId>`: one line on what it is and your advice. They approve or reject it from the card in the chat.",
    "4. On the 08:30 run only, also look for ONE idea per person that would help them reach a goal faster or another way: read the goals (`GET /api/companies/{companyId}/goals`) and their open projects and tasks, and look for a quicker route, an option they have not tried, an opportunity, or a risk to act on now. Send it as its own message with `priority` `normal` and `subjectKey` `idea-<goalId or topic>`: the idea in one sentence, why it helps, and the first step, ending with \"Shall I set it up?\". Send an idea only when it is specific and new to them; never repeat one they turned down. When the idea is a piece of work with several steps over days (or they mentioned a goal or errand in chat that has no mission yet), propose it as a mission instead (`POST /api/agents/me/missions`): a ready plan they approve with one tap, after which you run it.",
    "5. Missions you run (`GET /api/agents/me/missions`): for each open one, name its next step and anything due in the next two days in that person's update. Do not repeat what a check-in already told them today.",
    "6. If a message belongs in a group chat you share with that person (the chat is about that subject), pass its `chatId`.",
    "7. Close this task with one line: how many messages you sent and to whom.",
  ].join("\n"),
} as const;

/** Marks the lead agent's "Group mornings" routine (one per company, like the one above). */
export const TEAM_CHAT_MORNING_ROUTINE_ORIGIN_KIND = "team_chat_morning";

/**
 * Each weekday morning the lead agent looks after the group chats it is in:
 * what is still open in each, and who it is waiting on (group chats, 11 Dec 2026).
 */
export const TEAM_CHAT_MORNING_ROUTINE_TEMPLATE = {
  title: "Group mornings",
  cronExpression: "45 8 * * 1-5",
  timezone: "Europe/London",
  triggerLabel: "Weekdays at 08:45",
  description: [
    "Look after the group chats you are in, like a chief of staff on a Monday morning. Post only where it helps.",
    "",
    "1. List your groups: `GET /api/agents/me/team-chats` (newest activity first, with `openPolls`).",
    "2. For each group active in the last three days, or with open polls: read the last 40 messages (`GET /api/issues/<chatId>/comments?order=desc&limit=40`). Poll messages show the votes so far in `GET /api/team-chats/<chatId>/polls`. Find the tasks agreed there: `GET /api/companies/{companyId}/issues?q=<chatId>` (their descriptions link back to the chat).",
    "3. If something in that group is still open, post ONE short note there (`POST /api/issues/<chatId>/comments`): questions nobody answered, polls still waiting (name who has not voted), tasks agreed there that are due today, overdue or blocked (with their owner), and decisions waiting on someone. Lead with what needs someone today and mention them as `[@Name](user://<userId>)`. Add one idea when you see a quicker route to what the group is working towards.",
    "4. Skip a group with nothing open. Never post only to say good morning, and never repeat yesterday's note word for word.",
    "5. If a subject in a direct chat needs several people together, you may start a group for it: `POST /api/agents/me/team-chats` with `title`, `userIds` and a first message in `body` saying why and what you need from whom.",
    "6. Close this task with one line: which groups you posted in.",
  ].join("\n"),
} as const;

/** Earlier wordings of the template, so a routine still on one is brought up to date. */
export const AGENT_MESSAGE_ROUTINE_PREVIOUS_DESCRIPTIONS: readonly string[] = [
  // Before missions (#1353, 7 Dec 2026).
  [
      "You may message people first. Do it now for each person who needs to hear from you, and send nothing to anyone who does not.",
      "",
      "1. List the people you may message: `GET /api/agents/me/messages/people`.",
      "2. For each person, before you write:",
      "   - Read your last messages with them: `GET /api/agents/me/messages/chats?userId=<userId>`, then `GET /api/issues/<issueId>/comments?order=desc&limit=20` on the direct chat. Do not repeat what you already told them, and follow what they asked for (\"tell me about new leads\", \"stop sending build failures\").",
      "   - Find what changed for them since your last message: decisions and approvals waiting on them, work ready for their review, work they asked for that finished, things blocked on them, client deals that moved.",
      "3. If something changed, send ONE message: `POST /api/agents/me/messages` with `userId`, `body`, `priority` and `subjectKey` `round-<YYYY-MM-DD>-<HH>`. Lead with what needs them, then what moved. Use `urgent` only for a decision blocking work, a client waiting, or something broken.",
      "   For each approval waiting on them (`GET /api/companies/{companyId}/approvals?status=pending`) that you have not sent yet, send it as its own message with `approvalId` set and `subjectKey` `approval-<approvalId>`: one line on what it is and your advice. They approve or reject it from the card in the chat.",
      "4. On the 08:30 run only, also look for ONE idea per person that would help them reach a goal faster or another way: read the goals (`GET /api/companies/{companyId}/goals`) and their open projects and tasks, and look for a quicker route, an option they have not tried, an opportunity, or a risk to act on now. Send it as its own message with `priority` `normal` and `subjectKey` `idea-<goalId or topic>`: the idea in one sentence, why it helps, and the first step, ending with \"Shall I set it up?\". Send an idea only when it is specific and new to them; never repeat one they turned down.",
      "5. If a message belongs in a group chat you share with that person (the chat is about that subject), pass its `chatId`.",
      "6. Close this task with one line: how many messages you sent and to whom.",
    ].join("\n"),
];

export type EnsureAgentMessageRoutineResult =
  | { status: "created"; routineId: string }
  | { status: "exists"; routineId: string }
  | { status: "updated"; routineId: string }
  | { status: "skipped"; reason: "no_lead_agent" };

/** Create the lead agent's "Keep people posted" routine once. Safe to call more than once. */
export async function ensureAgentMessageRoutine(db: Db, companyId: string): Promise<EnsureAgentMessageRoutineResult> {
  const existing = await db
    .select({ id: routines.id, description: routines.description })
    .from(routines)
    .where(and(eq(routines.companyId, companyId), eq(routines.originKind, AGENT_MESSAGE_ROUTINE_ORIGIN_KIND)))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (existing) {
    // A routine still on an older wording of this template gets the current
    // one; a routine someone edited by hand is left alone.
    const current = AGENT_MESSAGE_ROUTINE_TEMPLATE.description.replaceAll("{companyId}", companyId);
    const older = AGENT_MESSAGE_ROUTINE_PREVIOUS_DESCRIPTIONS.map((text) => text.replaceAll("{companyId}", companyId));
    if (existing.description && existing.description !== current && older.includes(existing.description)) {
      await db.update(routines).set({ description: current, updatedAt: new Date() }).where(eq(routines.id, existing.id));
      return { status: "updated", routineId: existing.id };
    }
    return { status: "exists", routineId: existing.id };
  }

  const chart = await db
    .select({ id: agents.id, name: agents.name, role: agents.role, status: agents.status, reportsTo: agents.reportsTo, createdAt: agents.createdAt })
    .from(agents)
    .where(eq(agents.companyId, companyId));
  const { leadId } = resolveExecutives(chart);
  if (!leadId) return { status: "skipped", reason: "no_lead_agent" };

  const svc = routineService(db);
  const template = AGENT_MESSAGE_ROUTINE_TEMPLATE;
  const routine = await svc.create(
    companyId,
    {
      title: template.title,
      description: template.description.replaceAll("{companyId}", companyId),
      assigneeAgentId: leadId,
      priority: "medium",
      status: "active",
      concurrencyPolicy: "coalesce_if_active",
      catchUpPolicy: "skip_missed",
      variables: [],
    },
    { agentId: null, userId: null },
  );
  await db.update(routines).set({ originKind: AGENT_MESSAGE_ROUTINE_ORIGIN_KIND }).where(eq(routines.id, routine.id));
  await svc.createTrigger(
    routine.id,
    {
      kind: "schedule",
      label: template.triggerLabel,
      enabled: true,
      cronExpression: template.cronExpression,
      timezone: template.timezone,
    },
    { agentId: null, userId: null },
  );
  return { status: "created", routineId: routine.id };
}

/** Create the lead agent's "Group mornings" routine once. Archiving it turns it off for good. */
export async function ensureTeamChatMorningRoutine(db: Db, companyId: string): Promise<EnsureAgentMessageRoutineResult> {
  const existing = await db
    .select({ id: routines.id })
    .from(routines)
    .where(and(eq(routines.companyId, companyId), eq(routines.originKind, TEAM_CHAT_MORNING_ROUTINE_ORIGIN_KIND)))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (existing) return { status: "exists", routineId: existing.id };
  const chart = await db
    .select({ id: agents.id, name: agents.name, role: agents.role, status: agents.status, reportsTo: agents.reportsTo, createdAt: agents.createdAt })
    .from(agents)
    .where(eq(agents.companyId, companyId));
  const { leadId } = resolveExecutives(chart);
  if (!leadId) return { status: "skipped", reason: "no_lead_agent" };
  const svc = routineService(db);
  const template = TEAM_CHAT_MORNING_ROUTINE_TEMPLATE;
  const routine = await svc.create(
    companyId,
    {
      title: template.title,
      description: template.description.replaceAll("{companyId}", companyId),
      assigneeAgentId: leadId,
      priority: "medium",
      status: "active",
      concurrencyPolicy: "coalesce_if_active",
      catchUpPolicy: "skip_missed",
      variables: [],
    },
    { agentId: null, userId: null },
  );
  await db.update(routines).set({ originKind: TEAM_CHAT_MORNING_ROUTINE_ORIGIN_KIND }).where(eq(routines.id, routine.id));
  await svc.createTrigger(
    routine.id,
    { kind: "schedule", label: template.triggerLabel, enabled: true, cronExpression: template.cronExpression, timezone: template.timezone },
    { agentId: null, userId: null },
  );
  return { status: "created", routineId: routine.id };
}

/** At startup: every active company with a lead agent gets the routines once. */
export async function ensureAgentMessageRoutines(db: Db): Promise<number> {
  const rows = await db.select({ id: companies.id }).from(companies).where(ne(companies.status, "archived"));
  let created = 0;
  const teamChats = await isEntitled(db, "enableTeamChat").catch(() => false);
  for (const row of rows) {
    const result = await ensureAgentMessageRoutine(db, row.id);
    if (result.status === "created") created += 1;
    // Group mornings only where group chats are switched on.
    if (teamChats) {
      const groups = await ensureTeamChatMorningRoutine(db, row.id);
      if (groups.status === "created") created += 1;
    }
  }
  return created;
}
