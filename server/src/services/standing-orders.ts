import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { routineTriggers, routines, type Db } from "@greatstone/db";
import {
  STANDING_ORDER_ORIGIN_KIND,
  createStandingOrderSchema,
  type CreateStandingOrder,
  type StandingOrderKind,
  type StandingOrderSummary,
} from "@greatstone/shared";
import { conflict, notFound, unprocessable } from "../errors.js";
import { logActivity } from "./activity-log.js";
import { agentMessageService, type AgentMessageService } from "./agent-messages.js";
import { validateCron } from "./cron.js";
import { routineService } from "./routines.js";

/**
 * Standing orders (11 Dec 2026): something a person asks an agent to do on a
 * schedule, set up from chat in one call. It is a routine the agent runs for
 * that person (origin_kind standing_order, origin_id = their user id); each
 * run sends its result to their chat. See packages/shared/src/standing-orders.ts.
 */

const KIND_MARKER = /^Kind: (report|watch)$/m;
const SCHEDULE_MARKER = /^Schedule: (.+)$/m;

export function standingOrderDescription(input: CreateStandingOrder, personName: string): string {
  const deliver = input.kind === "watch"
    ? `Send ${personName} a message only when the condition is met or something changed that they would want to know. When nothing is worth saying, send nothing and close this task with "Nothing new".`
    : `Send ${personName} the result every time, short and leading with the point. If there is truly nothing, say so in one line.`;
  return [
    `Standing order for ${personName}, set up from chat. Run it exactly as asked:`,
    "",
    input.instructions,
    "",
    "---",
    `Kind: ${input.kind}`,
    `Schedule: ${input.scheduleLabel}`,
    `Deliver: ${deliver} Use POST /api/agents/me/messages with userId ${input.userId} and subjectKey "standing-{routineId}-<YYYY-MM-DD>". Do not repeat what an earlier run already told them.`,
    `If ${personName} asks to stop or change it, use DELETE /api/agents/me/standing-orders/{routineId} or set up a new one.`,
    "Close this task with one line: what you sent, or \"Nothing new\".",
  ].join("\n");
}

export function standingOrderService(
  db: Db,
  options: { messages?: Pick<AgentMessageService, "send" | "assertExecutive" | "listPeople"> } = {},
) {
  const messages = options.messages ?? agentMessageService(db);
  const routinesSvc = routineService(db);

  async function personName(companyId: string, agentId: string, userId: string) {
    const people = await messages.listPeople(companyId, agentId);
    const person = people.find((row) => row.userId === userId);
    if (!person) throw notFound("No active person with that id you may message in this company");
    return person.name;
  }

  async function list(companyId: string, filter: { agentId?: string; userId?: string; includeArchived?: boolean } = {}): Promise<StandingOrderSummary[]> {
    const rows = await db
      .select()
      .from(routines)
      .where(and(
        eq(routines.companyId, companyId),
        eq(routines.originKind, STANDING_ORDER_ORIGIN_KIND),
        filter.agentId ? eq(routines.assigneeAgentId, filter.agentId) : undefined,
        filter.userId ? eq(routines.originId, filter.userId) : undefined,
        filter.includeArchived ? undefined : sql`${routines.status} <> 'archived'`,
      ))
      .orderBy(desc(routines.createdAt));
    const triggers = rows.length
      ? await db
        .select({ routineId: routineTriggers.routineId, nextRunAt: routineTriggers.nextRunAt })
        .from(routineTriggers)
        .where(and(inArray(routineTriggers.routineId, rows.map((row) => row.id)), eq(routineTriggers.kind, "schedule")))
      : [];
    const next = new Map(triggers.map((row) => [row.routineId, row.nextRunAt]));
    return rows.map((row) => ({
      routineId: row.id,
      title: row.title,
      kind: (KIND_MARKER.exec(row.description ?? "")?.[1] ?? "report") as StandingOrderKind,
      scheduleLabel: SCHEDULE_MARKER.exec(row.description ?? "")?.[1] ?? null,
      userId: row.originId,
      agentId: row.assigneeAgentId,
      status: row.status,
      nextRunAt: row.status === "active" ? next.get(row.id)?.toISOString() ?? null : null,
      lastTriggeredAt: row.lastTriggeredAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  return {
    list,

    async create(companyId: string, agentId: string, raw: CreateStandingOrder, meta: { runId?: string | null } = {}) {
      const input = createStandingOrderSchema.parse(raw);
      await messages.assertExecutive(companyId, agentId);
      const name = await personName(companyId, agentId, input.userId);
      const cronError = validateCron(input.cron);
      if (cronError) throw unprocessable(`That schedule is not a valid cron: ${cronError}`);
      const existing = (await list(companyId, { userId: input.userId }))
        .find((order) => order.title.toLowerCase() === input.title.toLowerCase());
      if (existing) throw conflict(`"${existing.title}" is already set up for this person. Stop it first, or pick another name.`);

      const actor = { agentId, userId: null, actorResponsibleUserId: input.userId, runId: meta.runId ?? null };
      const routine = await routinesSvc.create(
        companyId,
        {
          title: input.title,
          description: standingOrderDescription(input, name),
          assigneeAgentId: agentId,
          priority: "medium",
          status: "active",
          concurrencyPolicy: "coalesce_if_active",
          catchUpPolicy: "skip_missed",
          variables: [],
        },
        actor,
      );
      const description = standingOrderDescription(input, name).replaceAll("{routineId}", routine.id);
      await db
        .update(routines)
        .set({ originKind: STANDING_ORDER_ORIGIN_KIND, originId: input.userId, responsibleUserId: input.userId, description })
        .where(eq(routines.id, routine.id));
      try {
        await routinesSvc.createTrigger(
          routine.id,
          { kind: "schedule", label: input.scheduleLabel, enabled: true, cronExpression: input.cron, timezone: input.timezone },
          actor,
        );
      } catch (error) {
        await db.update(routines).set({ status: "archived" }).where(eq(routines.id, routine.id));
        throw error;
      }
      const sent = await messages.send(
        companyId,
        agentId,
        {
          userId: input.userId,
          body: input.message ?? `Done. ${input.scheduleLabel}, I will ${input.kind === "watch" ? "check and tell you when it matters" : "send you"}: ${input.title}. Say "stop ${input.title}" any time.`,
          priority: "fyi",
          subjectKey: `standing-${routine.id}`,
        },
        meta,
      );
      await logActivity(db, {
        companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
        action: "standing_order.created", entityType: "routine", entityId: routine.id,
        details: { title: input.title, forUserId: input.userId, kind: input.kind, cron: input.cron, timezone: input.timezone },
      });
      const [summary] = (await list(companyId, { agentId })).filter((order) => order.routineId === routine.id);
      return { standingOrder: summary!, chatIssueId: sent.issueId };
    },

    /** The agent stops one it runs (the person asked); the routine is archived, not deleted. */
    async stop(companyId: string, agentId: string, routineId: string, meta: { runId?: string | null } = {}) {
      const [row] = await db
        .select()
        .from(routines)
        .where(and(eq(routines.id, routineId), eq(routines.companyId, companyId), eq(routines.originKind, STANDING_ORDER_ORIGIN_KIND)));
      if (!row || row.assigneeAgentId !== agentId) throw notFound("No standing order with that id that you run");
      if (row.status !== "archived") {
        await db.update(routines).set({ status: "archived", updatedAt: new Date() }).where(eq(routines.id, routineId));
        await logActivity(db, {
          companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
          action: "standing_order.stopped", entityType: "routine", entityId: routineId,
          details: { title: row.title, forUserId: row.originId },
        });
      }
      return { routineId, status: "archived" as const };
    },
  };
}

export type StandingOrderService = ReturnType<typeof standingOrderService>;
