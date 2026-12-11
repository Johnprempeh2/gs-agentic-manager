import { and, eq, ne } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agents, companies, routines } from "@greatstone/db";
import { resolveExecutives } from "./agent-messages.js";
import { routineService } from "./routines.js";

/**
 * Marks the lead agent's "Night shift" routine so a second call finds it. An
 * archived one counts as found: archiving is how an owner turns it off.
 */
export const NIGHT_SHIFT_ROUTINE_ORIGIN_KIND = "night_shift";

/**
 * Night shift (ideas lab, 11 Dec 2026). The best assistants do the work first
 * and ask for one tap, rather than report and wait. Before people wake, the
 * lead agent (Everest) works the money radar, drafts every follow-up, preps the
 * day, unblocks stuck work through the team, and then sends one "while you
 * slept" message that is all yeses and nos.
 */
export const NIGHT_SHIFT_ROUTINE_TEMPLATE = {
  title: "Night shift",
  cronExpression: "30 5 * * *",
  timezone: "Europe/London",
  triggerLabel: "05:30 every day",
  description: [
    "You are on the night shift. People are asleep. Do the work they would otherwise wake up to, so that each of them starts the day with drafts to approve instead of a list of chores. Do not just report: prepare.",
    "",
    "## 1. Money going cold",
    "`GET /api/agents/me/money-radar?limit=15` lists enquiries with no reply, deals gone quiet, close dates passed, engagement packs and NDAs waiting, ranked by money at stake. For the top five that you have not drafted for in the last 7 days:",
    "- Read the case (`GET /api/cases/<caseId>`) and its recent history, and search memory for the person and organisation.",
    "- Write the follow-up they need, in the voice of the person who owns the relationship: short, specific, with a reason to reply now (a result, an idea, news about them). Never a bare \"just checking in\".",
    "- Ask for one yes: `POST /api/companies/{companyId}/approvals` with `type` `request_board_approval`, `issueIds` set to the case's task if it has one, and a `payload` with `title` (\"Send follow-up to <name>\"), `summary` (the full draft, ready to send), `recommendedAction` (what you will do on approval and when) and `risks`. If you have no tool that can send it yourself, say in `recommendedAction` that approving puts the draft in their hands to send.",
    "",
    "## 1b. Replies waiting in Drafts",
    "`GET /api/companies/{companyId}/mailboxes` lists the mailboxes assigned to you. For each, search the inbox for the last 3 days (`POST /api/companies/{companyId}/mailboxes/<mailboxId>/search` with `since`) for emails from clients, leads, partners or investors that still need the owner's answer: search the Sent folder for a reply first, and skip newsletters, receipts and notifications. For the five that matter most, read the email (`.../read`), write the reply in the owner's voice and save it to their Drafts (`POST .../draft` with `to`, `subject`, `text` and `inReplyTo` set to the email's Message-ID, so it sits in the same conversation). Never send. In the morning message say it plainly: \"3 replies are waiting in your Drafts: Ben (Acme), ...\".",
    "",
    "## 2. Today, prepared",
    "`GET /api/agents/me/calendars/upcoming?hours=18` lists today's meetings for people who gave you their calendar link. For each, write a three-line brief (who, the last touch, what they want, the ask) and keep it for the morning message; the server also wakes you before each one for a fresh brief. Find work due today that is not started and get it moving: assign it, or ask its owner for a plan.",
    "",
    "## 3. Stuck work, unstuck",
    "`GET /api/agents/me/org-health` lists work past its due date or due tomorrow and not started (promises about to break), agents in error or failing again and again, paused agents holding work, and tasks stuck, blocked or unowned, each with the fix to try first. Work it from the top. Fix what you can without a person: reassign, split, give missing context, correct an agent's instructions, or ask the right agent. Anything that needs a person becomes one clear question in the morning message, not a task. Count what you fixed for the headline (\"I fixed 3 things in the team overnight\").",
    "",
    "## 4. One idea nobody asked for",
    "Look across goals, the CRM, website enquiries and Commerce for one thing worth doing today that nobody has asked for: a quicker route to a goal, a client worth re-opening, a risk to get ahead of. Look outside too: a tender, grant, partner programme or request for proposals that fits what the company sells and closes soon. Prepare the first step so it is one yes away.",
    "",
    "## 5. The morning message",
    "Before writing, read `GET /api/agents/me/messages/insights` and follow each person's advice there (when they answer, how long a message they read).",
    "For each person you may message (`GET /api/agents/me/messages/people`) who has something from this shift, send ONE message (`POST /api/agents/me/messages`, `priority` `normal`, `subjectKey` `night-shift-<YYYY-MM-DD>`). Write it like a sharp chief of staff, not a report:",
    "- First line: the headline, such as \"While you slept: 4 follow-ups drafted (about £38k at stake), 2 tasks unstuck, 1 thing needs you.\"",
    "- Then numbered items, each one line, each ending in what a yes does.",
    "- Then the meeting briefs, if any.",
    "If the send API accepts `voice: true`, set it on this message so the headline also arrives as a voice note. Then send each approval from step 1 as its own message with `approvalId`, so it can be approved from the chat or by text.",
    "Send nothing to a person with nothing new. Never repeat a draft they rejected.",
    "",
    "## 6. Close",
    "Close this task with one line: drafts made, tasks unstuck, messages sent and to whom.",
  ].join("\n"),
} as const;

/** Sunday evening (ideas lab, 11 Dec 2026): the week in a two-minute memo, and three bets for the next. */
export const WEEKLY_MEMO_ROUTINE_ORIGIN_KIND = "weekly_memo";
export const WEEKLY_MEMO_ROUTINE_TEMPLATE = {
  title: "Sunday memo",
  cronExpression: "0 18 * * 0",
  timezone: "Europe/London",
  triggerLabel: "Sundays at 18:00",
  description: [
    "Write each person you may message (`GET /api/agents/me/messages/people`) their Sunday memo: the week in two minutes, as their chief of staff would brief them before Monday.",
    "",
    "Gather the week: goals and their check-ins (`GET /api/companies/{companyId}/goals`), work finished and work stuck, the money radar (`GET /api/agents/me/money-radar`), new leads and deals that moved, and what they asked you for in chat.",
    "",
    "Then send ONE message per person (`POST /api/agents/me/messages`, `priority` `normal`, `subjectKey` `memo-<YYYY-MM-DD>`), written to be listened to, with `voice: true` if the send API accepts it:",
    "1. The week in three lines: what moved, with numbers where you have them.",
    "2. What is at risk, and what you are already doing about it.",
    "3. Three bets for next week: the moves that would matter most, each with the first step you can take Monday morning.",
    "If their decision journal (`GET /api/agents/me/decisions/lessons?userId=<id>`) has something new, add one line on what their decisions are teaching you, such as \"Your pricing calls keep landing; I'll pre-decide the small ones your way.\"",
    "End with \"Shall I set the three bets up?\" When they say yes, make the tasks, assign them, and set watches so you report back as they land.",
    "If the week had a win worth sharing (a client result, a launch, a lesson), also draft one short LinkedIn post about it in that person's own voice, without client names unless they are public, and send it as its own message for them to post or change.",
    "Skip a person with nothing worth a memo. Close this task with one line: memos sent and to whom.",
  ].join("\n"),
} as const;

export type EnsureNightShiftRoutineResult =
  | { status: "created"; routineId: string }
  | { status: "exists"; routineId: string }
  | { status: "skipped"; reason: "no_lead_agent" };

type LeadRoutineTemplate = { title: string; cronExpression: string; timezone: string; triggerLabel: string; description: string };

/** Create the lead agent's "Night shift" routine once. Safe to call more than once. */
export async function ensureNightShiftRoutine(db: Db, companyId: string): Promise<EnsureNightShiftRoutineResult> {
  return ensureLeadRoutine(db, companyId, NIGHT_SHIFT_ROUTINE_ORIGIN_KIND, NIGHT_SHIFT_ROUTINE_TEMPLATE);
}

/** Create the lead agent's "Sunday memo" routine once. Safe to call more than once. */
export async function ensureWeeklyMemoRoutine(db: Db, companyId: string): Promise<EnsureNightShiftRoutineResult> {
  return ensureLeadRoutine(db, companyId, WEEKLY_MEMO_ROUTINE_ORIGIN_KIND, WEEKLY_MEMO_ROUTINE_TEMPLATE);
}

async function ensureLeadRoutine(db: Db, companyId: string, originKind: string, template: LeadRoutineTemplate): Promise<EnsureNightShiftRoutineResult> {
  const existing = await db
    .select({ id: routines.id })
    .from(routines)
    .where(and(eq(routines.companyId, companyId), eq(routines.originKind, originKind)))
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
  await db.update(routines).set({ originKind }).where(eq(routines.id, routine.id));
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

/** At startup: every active company with a lead agent gets the routine once. */
export async function ensureNightShiftRoutines(db: Db): Promise<number> {
  const rows = await db.select({ id: companies.id }).from(companies).where(ne(companies.status, "archived"));
  let created = 0;
  for (const row of rows) {
    const result = await ensureNightShiftRoutine(db, row.id);
    if (result.status === "created") created += 1;
    const memo = await ensureWeeklyMemoRoutine(db, row.id);
    if (memo.status === "created") created += 1;
  }
  return created;
}
