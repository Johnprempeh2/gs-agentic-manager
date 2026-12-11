import express from "express";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  activityLog,
  agents,
  approvals,
  authUsers,
  companyMemberships,
  issueApprovals,
  issueComments,
  issueParticipants,
  issueReadStates,
  issueRelations,
  issues,
} from "@greatstone/db";
import { MISSION_APPROVAL_TYPE, MISSION_ORIGIN_KIND, type MissionPlanPayload, type ProposeMission } from "@greatstone/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { errorHandler } from "../middleware/index.js";
import { missionRoutes } from "../routes/missions.js";
import { agentMessageService } from "../services/agent-messages.js";
import { defaultMissionMessage, isClearYes, missionPhoneText, missionService, nextCheckInAt } from "../services/missions.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

describe("nextCheckInAt", () => {
  it("lands on 09:00 London, in winter and in summer", () => {
    const winter = nextCheckInAt(new Date("2026-12-11T15:00:00Z"), 48);
    expect(winter.toISOString()).toBe("2026-12-13T09:00:00.000Z");
    const summer = nextCheckInAt(new Date("2027-06-01T15:00:00Z"), 24);
    expect(summer.toISOString()).toBe("2027-06-02T08:00:00.000Z");
  });

  it("never returns a time before the start", () => {
    const from = new Date("2026-12-11T10:00:00Z");
    expect(nextCheckInAt(from, 0).getTime()).toBeGreaterThan(from.getTime());
  });
});

describe("isClearYes", () => {
  it("accepts a short plain yes and refuses anything that hedges, asks or changes the plan", () => {
    for (const yes of ["yes", "Yes!", "yeah go ahead", "Do it", "set it up please", "ok", "\u{1F44D}", "\u{1F44D}\u{1F3FD}", "Sounds good, thanks", "Let's do it"]) {
      expect(isClearYes(yes), yes).toBe(true);
    }
    for (const not of ["no", "yes but change step 2", "yesterday was busy", "ok?", "wait", "not yet", "yes, later", "hmm", "Go to the bank instead", "x".repeat(200)]) {
      expect(isClearYes(not), not).toBe(false);
    }
  });
});

describe("missionPhoneText", () => {
  it("lists the steps with who does each and by when, for a phone that cannot show the card", () => {
    const text = missionPhoneText({
      title: "Schengen visa",
      targetDate: "2027-03-06",
      steps: [
        { key: "a", title: "Confirm the document list", owner: "agent", after: [] },
        { key: "b", title: "Download bank statements", owner: "person", dueDate: "2027-01-20", after: [] },
      ] as ProposeMission["steps"],
    });
    expect(text).toBe("The plan for Schengen visa, done by 6 Mar:\n1. Confirm the document list (me)\n2. Download bank statements (you, by 20 Jan)");
  });
});

describe("defaultMissionMessage", () => {
  it("says what the agent takes, what needs the person, and asks for the yes", () => {
    const text = defaultMissionMessage({
      title: "Schengen visa",
      outcome: "Visa in hand before 20 March.",
      targetDate: "2027-03-06",
      checkIn: "every_2_days",
      checklist: [{ label: "Passport" }],
      steps: [
        { key: "a", title: "Research", owner: "agent", after: [] },
        { key: "b", title: "Attend", owner: "person", after: ["a"] },
      ],
    });
    expect(text).toContain("done by Sat 6 Mar");
    expect(text).toContain("2 steps: I take 1, 1 needs you.");
    expect(text).toContain("every other morning");
    expect(text).not.toMatch(/[–—]/);
  });
});

describeEmbeddedPostgres("missions", () => {
  const ctx = useEmbeddedPostgres("gsam-missions-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(issueApprovals);
      await db.delete(issueRelations);
      await db.delete(approvals);
      await db.delete(issueReadStates);
      await db.delete(issueParticipants);
      await db.delete(issueComments);
      await db.delete(issues);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  let clock = new Date("2026-12-11T10:00:00Z");
  const wakes: Array<{ agentId: string; reason: string; issueId: string }> = [];
  beforeEach(() => {
    clock = new Date("2026-12-11T10:00:00Z");
    wakes.length = 0;
  });
  const heartbeat = {
    wakeup: async (agentId: string, opts: { reason?: string | null; payload?: Record<string, unknown> | null }) => {
      wakes.push({ agentId, reason: String(opts.reason), issueId: String(opts.payload?.issueId) });
      return null;
    },
  };
  const messages = () => agentMessageService(ctx.db, {
    push: { sendToUser: async () => ({ targets: 1, delivered: 1 }) },
    chats: { notifyPeople: async () => 1 },
    now: () => clock,
  });
  const service = () => missionService(ctx.db, { messages: messages(), heartbeat: heartbeat as never, now: () => clock });

  async function addPerson(companyId: string, name: string) {
    const userId = `user-${name}-${randomUUID().slice(0, 6)}`;
    await ctx.db.insert(authUsers).values({ id: userId, name, email: `${userId}@test.local`, createdAt: new Date(), updatedAt: new Date() });
    await ctx.db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: userId, status: "active", membershipRole: "operator", updatedAt: new Date() });
    return userId;
  }

  async function addAgent(companyId: string, name: string, extra: { role?: string; reportsTo?: string } = {}) {
    const [agent] = await ctx.db
      .insert(agents)
      .values({ companyId, name, role: extra.role ?? "general", reportsTo: extra.reportsTo ?? null, status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} })
      .returning();
    return agent!;
  }

  async function seed() {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Missions");
    const john = await addPerson(companyId, "John");
    const everest = await addAgent(companyId, "Everest", { role: "ceo" });
    const atlas = await addAgent(companyId, "Atlas", { reportsTo: everest.id });
    const helper = await addAgent(companyId, "Helper", { reportsTo: atlas.id });
    return { companyId, john, everest, atlas, helper };
  }

  function visaPlan(userId: string, extra: Partial<ProposeMission> = {}): ProposeMission {
    return {
      userId,
      title: "Schengen visa for Paris",
      outcome: "Visa in your passport before you fly on 20 March.",
      targetDate: "2027-03-06",
      checkIn: "every_2_days",
      checklist: [{ label: "Passport valid 3 months past return" }],
      notes: "France-Visas: apply up to 6 months ahead. Fee EUR 90.",
      steps: [
        { key: "requirements", title: "Confirm the document list", owner: "agent", after: [] },
        { key: "form", title: "Fill the France-Visas form", owner: "agent", after: ["requirements"] },
        { key: "appointment", title: "Attend the TLScontact appointment", owner: "person", dueDate: "2027-02-10", after: ["form"] },
      ],
      ...extra,
    };
  }

  function agentApp(companyId: string, agentId: string) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = { type: "agent", agentId, companyId, source: "agent_key" };
      next();
    });
    app.use("/api", missionRoutes(ctx.db, { service: service() }));
    app.use(errorHandler);
    return app;
  }

  it("sends one plan card to the person's chat, routed to them", async () => {
    const { companyId, john, everest } = await seed();
    const res = await request(agentApp(companyId, everest.id)).post("/api/agents/me/missions").send(visaPlan(john));
    expect(res.status).toBe(201);
    const [approval] = await ctx.db.select().from(approvals).where(eq(approvals.id, res.body.approvalId));
    expect(approval!.type).toBe(MISSION_APPROVAL_TYPE);
    expect(approval!.status).toBe("pending");
    expect(approval!.approverUserId).toBe(john);
    expect(approval!.requestedByAgentId).toBe(everest.id);
    const payload = approval!.payload as unknown as MissionPlanPayload;
    expect(payload.summary).toBe("Visa in your passport before you fly on 20 March.");
    expect(payload.steps).toHaveLength(3);
    const [comment] = await ctx.db.select().from(issueComments).where(eq(issueComments.id, res.body.commentId));
    expect(comment!.metadata?.outreach).toMatchObject({ approvalId: approval!.id, subjectKey: `mission-${approval!.id}` });
    expect(comment!.body).toContain("I can run \"Schengen visa for Paris\"");
    const [chat] = await ctx.db.select().from(issues).where(eq(issues.id, res.body.issueId));
    expect(chat!.conversationUserId).toBe(john);
    expect(await ctx.db.select().from(issueApprovals)).toHaveLength(0);
  });

  it("refuses agents below the executives, a step after an unknown step, and an unknown agent", async () => {
    const { companyId, john, everest, helper } = await seed();
    const below = await request(agentApp(companyId, helper.id)).post("/api/agents/me/missions").send(visaPlan(john));
    expect(below.status).toBe(403);
    const app = agentApp(companyId, everest.id);
    const badOrder = await request(app).post("/api/agents/me/missions").send(visaPlan(john, {
      steps: [{ key: "a", title: "A", owner: "agent", after: ["b"] }, { key: "b", title: "B", owner: "agent", after: [] }],
    }));
    expect(badOrder.status).toBe(400);
    const ghost = await request(app).post("/api/agents/me/missions").send(visaPlan(john, {
      steps: [{ key: "a", title: "A", owner: "agent", agentId: randomUUID(), after: [] }],
    }));
    expect(ghost.status).toBe(422);
    expect(await ctx.db.select().from(approvals)).toHaveLength(0);
  });

  it("on the person's yes, sets up the mission, its steps in order, and the first check-in, once", async () => {
    const { companyId, john, everest, atlas } = await seed();
    const svc = service();
    const plan = visaPlan(john);
    plan.steps[0] = { ...plan.steps[0]!, agentId: atlas.id };
    const proposed = await svc.propose(companyId, everest.id, plan);
    await ctx.db.update(approvals).set({ status: "approved", decidedByUserId: john }).where(eq(approvals.id, proposed.approvalId));
    const [row] = await ctx.db.select().from(approvals).where(eq(approvals.id, proposed.approvalId));
    const applied = await svc.applyApproval(row!, john);
    const payload = applied.payload as unknown as MissionPlanPayload;
    expect(payload.missionIssueId).toBeTruthy();
    expect(payload.nextCheckInAt).toBe("2026-12-13T09:00:00.000Z");

    const [mission] = await ctx.db.select().from(issues).where(eq(issues.id, payload.missionIssueId!));
    expect(mission!.originKind).toBe(MISSION_ORIGIN_KIND);
    expect(mission!.originId).toBe(proposed.approvalId);
    expect(mission!.assigneeAgentId).toBe(everest.id);
    expect(mission!.responsibleUserId).toBe(john);
    expect(mission!.description).toContain("How to run this mission");
    expect(mission!.description).toContain(`mission-${mission!.id}`);
    expect(mission!.description).toContain("- [ ] Passport valid 3 months past return");

    const steps = await ctx.db.select().from(issues).where(eq(issues.parentId, mission!.id));
    const byTitle = new Map(steps.map((step) => [step.title, step]));
    const requirements = byTitle.get("Confirm the document list")!;
    const form = byTitle.get("Fill the France-Visas form")!;
    const appointment = byTitle.get("Attend the TLScontact appointment")!;
    expect(requirements.assigneeAgentId).toBe(atlas.id);
    expect(requirements.status).toBe("todo");
    expect(form.assigneeAgentId).toBe(everest.id);
    expect(form.status).toBe("blocked");
    expect(appointment.assigneeUserId).toBe(john);
    expect(appointment.status).toBe("blocked");
    expect(appointment.description).toContain("Due ");

    const blocks = await ctx.db.select().from(issueRelations).where(eq(issueRelations.type, "blocks"));
    const pairs = blocks.map((rel) => `${rel.issueId}>${rel.relatedIssueId}`);
    expect(pairs).toContain(`${requirements.id}>${form.id}`);
    expect(pairs).toContain(`${form.id}>${appointment.id}`);
    // The mission itself is never blocked by its steps: a blocked task's runs are cancelled,
    // and the owning agent must be able to run on it for check-ins.
    expect(pairs.filter((pair) => pair.endsWith(`>${mission!.id}`))).toEqual([]);

    const links = await ctx.db.select().from(issueApprovals).where(eq(issueApprovals.approvalId, proposed.approvalId));
    expect(links.map((link) => link.issueId)).toEqual([mission!.id]);
    expect(wakes).toEqual([{ agentId: atlas.id, reason: "issue_assigned", issueId: requirements.id }]);

    const again = await svc.applyApproval(applied, john);
    expect(again.id).toBe(applied.id);
    expect(await ctx.db.select().from(issues).where(eq(issues.originKind, MISSION_ORIGIN_KIND))).toHaveLength(1);
    const started = await ctx.db.select().from(activityLog).where(eq(activityLog.action, "mission.started"));
    expect(started).toHaveLength(1);
  });

  it("wakes the owning agent when a check-in is due, then not again until the next one, and never once done", async () => {
    const { companyId, john, everest } = await seed();
    const svc = service();
    const proposed = await svc.propose(companyId, everest.id, visaPlan(john, { checkIn: "daily" }));
    await ctx.db.update(approvals).set({ status: "approved" }).where(eq(approvals.id, proposed.approvalId));
    const [row] = await ctx.db.select().from(approvals).where(eq(approvals.id, proposed.approvalId));
    const applied = await svc.applyApproval(row!, john);
    const missionId = (applied.payload as unknown as MissionPlanPayload).missionIssueId!;
    wakes.length = 0;

    expect(await svc.wakeDueCheckIns(heartbeat as never)).toEqual({ due: 0, woken: 0 });
    clock = new Date("2026-12-12T09:05:00Z");
    expect(await svc.wakeDueCheckIns(heartbeat as never)).toEqual({ due: 1, woken: 1 });
    expect(wakes).toEqual([{ agentId: everest.id, reason: "mission_check_in", issueId: missionId }]);
    expect(await svc.wakeDueCheckIns(heartbeat as never)).toEqual({ due: 0, woken: 0 });
    const [after] = await ctx.db.select().from(approvals).where(eq(approvals.id, proposed.approvalId));
    expect((after!.payload as unknown as MissionPlanPayload).nextCheckInAt).toBe("2026-12-13T09:00:00.000Z");

    await ctx.db.update(issues).set({ status: "done" }).where(eq(issues.id, missionId));
    clock = new Date("2026-12-14T09:05:00Z");
    expect(await svc.wakeDueCheckIns(heartbeat as never)).toEqual({ due: 0, woken: 0 });
    const [summary] = await svc.list(companyId, { userId: john, includeClosed: true });
    expect(summary!.status).toBe("done");
    await ctx.db.update(issues).set({ completedAt: new Date("2026-12-14T08:00:00Z") }).where(eq(issues.id, missionId));
    // A finished mission stays on the open list for a few days, then drops off.
    expect((await svc.list(companyId, { userId: john })).map((m) => [m.status, m.doneAt])).toEqual([["done", "2026-12-14T08:00:00.000Z"]]);
    clock = new Date("2026-12-18T09:00:00Z");
    expect(await svc.list(companyId, { userId: john })).toEqual([]);
  });

  it("pauses until a date (no check-ins), restarts by itself on that day, changes cadence, and cancels with its open steps", async () => {
    const { companyId, john, everest } = await seed();
    const svc = service();
    const proposed = await svc.propose(companyId, everest.id, visaPlan(john, { checkIn: "daily" }));
    await ctx.db.update(approvals).set({ status: "approved" }).where(eq(approvals.id, proposed.approvalId));
    const [row] = await ctx.db.select().from(approvals).where(eq(approvals.id, proposed.approvalId));
    const applied = await svc.applyApproval(row!, john);
    const plan = applied.payload as unknown as MissionPlanPayload;
    const app = agentApp(companyId, everest.id);
    wakes.length = 0;

    const bad = await request(app).patch(`/api/agents/me/missions/${proposed.approvalId}`).send({ action: "check_in" });
    expect(bad.status).toBe(400);
    const paused = await request(app).patch(`/api/agents/me/missions/${proposed.approvalId}`).send({ action: "pause", until: "2026-12-20", reason: "Travelling" });
    expect(paused.status).toBe(200);
    expect(paused.body).toMatchObject({ status: "paused", pausedUntil: "2026-12-20", nextCheckInAt: "2026-12-20T09:00:00.000Z" });

    clock = new Date("2026-12-15T09:05:00Z");
    expect(await svc.wakeDueCheckIns(heartbeat as never)).toEqual({ due: 0, woken: 0 });
    clock = new Date("2026-12-20T09:05:00Z");
    expect(await svc.wakeDueCheckIns(heartbeat as never)).toEqual({ due: 1, woken: 1 });
    expect((await svc.getForAgent(companyId, everest.id, proposed.approvalId)).status).toBe("active");

    const weekly = await request(app).patch(`/api/agents/me/missions/${proposed.approvalId}`).send({ action: "check_in", checkIn: "weekly" });
    expect(weekly.body).toMatchObject({ checkIn: "weekly", nextCheckInAt: "2026-12-27T09:00:00.000Z" });
    const resume = await request(app).patch(`/api/agents/me/missions/${proposed.approvalId}`).send({ action: "resume" });
    expect(resume.status).toBe(422);

    const cancelled = await request(app).patch(`/api/agents/me/missions/${proposed.approvalId}`).send({ action: "cancel", reason: "Trip off" });
    expect(cancelled.body.status).toBe("cancelled");
    const stepRows = await ctx.db.select({ status: issues.status }).from(issues).where(inArray(issues.id, Object.values(plan.stepIssueIds!)));
    expect(stepRows.every((step) => step.status === "cancelled")).toBe(true);
    const again = await request(app).patch(`/api/agents/me/missions/${proposed.approvalId}`).send({ action: "pause" });
    expect(again.status).toBe(422);
    const logged = await ctx.db.select({ action: activityLog.action }).from(activityLog).where(eq(activityLog.companyId, companyId));
    expect(logged.map((entry) => entry.action)).toEqual(expect.arrayContaining(["mission.paused", "mission.check_in_changed", "mission.cancelled"]));
  });

  it("lists a person's missions with progress and the next open step", async () => {
    const { companyId, john, everest } = await seed();
    const svc = service();
    const proposed = await svc.propose(companyId, everest.id, visaPlan(john));
    let [summary] = await svc.list(companyId, { userId: john });
    expect(summary!.status).toBe("proposed");
    expect(summary!.stepsTotal).toBe(3);
    await ctx.db.update(approvals).set({ status: "approved" }).where(eq(approvals.id, proposed.approvalId));
    const [row] = await ctx.db.select().from(approvals).where(eq(approvals.id, proposed.approvalId));
    const applied = await svc.applyApproval(row!, john);
    const stepIds = (applied.payload as unknown as MissionPlanPayload).stepIssueIds!;
    await ctx.db.update(issues).set({ status: "done" }).where(eq(issues.id, stepIds.requirements!));
    [summary] = await svc.list(companyId, { userId: john });
    expect(summary!.status).toBe("active");
    expect(summary!.stepsDone).toBe(1);
    expect(summary!.nextStep?.key).toBe("form");
    expect(summary!.missionIdentifier).toBeTruthy();
    const res = await request(agentApp(companyId, everest.id)).get(`/api/agents/me/missions/${proposed.approvalId}`);
    expect(res.status).toBe(200);
    expect(res.body.steps.map((step: { key: string }) => step.key)).toEqual(["requirements", "form", "appointment"]);
    const other = await addAgent(companyId, "Other", { role: "cto" });
    expect((await request(agentApp(companyId, other.id)).get(`/api/agents/me/missions/${proposed.approvalId}`)).status).toBe(404);
    expect(await ctx.db.select().from(approvals).where(and(eq(approvals.companyId, companyId), eq(approvals.type, MISSION_APPROVAL_TYPE)))).toHaveLength(1);
  });

  it("texts the person as steps finish, with what is next, once per step, and leaves the last step to the agent", async () => {
    const { companyId, john, everest } = await seed();
    const svc = service();
    const proposed = await svc.propose(companyId, everest.id, visaPlan(john));
    await ctx.db.update(approvals).set({ status: "approved" }).where(eq(approvals.id, proposed.approvalId));
    const [row] = await ctx.db.select().from(approvals).where(eq(approvals.id, proposed.approvalId));
    const applied = await svc.applyApproval(row!, john);
    const ids = (applied.payload as unknown as MissionPlanPayload).stepIssueIds!;
    const chatComments = async () => (await ctx.db.select().from(issueComments).where(eq(issueComments.issueId, proposed.issueId))).map((c) => c.body);
    const before = (await chatComments()).length;

    expect(await svc.notifyStepProgress()).toEqual({ missions: 1, sent: 0 });
    await ctx.db.update(issues).set({ status: "done" }).where(eq(issues.id, ids.requirements!));
    await ctx.db.update(issues).set({ status: "done" }).where(eq(issues.id, ids.form!));
    expect(await svc.notifyStepProgress()).toEqual({ missions: 1, sent: 1 });
    const bodies = await chatComments();
    expect(bodies).toHaveLength(before + 1);
    const last = bodies.find((body) => body.startsWith("Schengen visa for Paris: 2 of 3 done."))!;
    expect(last).toContain("Done: Confirm the document list");
    expect(last).toContain("Done: Fill the France-Visas form");
    expect(last).toContain("Next, for you: Attend the TLScontact appointment, by Wed 10 Feb.");
    expect(await svc.notifyStepProgress()).toEqual({ missions: 1, sent: 0 });

    wakes.length = 0;
    await ctx.db.update(issues).set({ status: "done" }).where(eq(issues.id, ids.appointment!));
    expect(await svc.notifyStepProgress()).toEqual({ missions: 1, sent: 0 });
    const missionId = (applied.payload as unknown as MissionPlanPayload).missionIssueId!;
    expect(wakes).toEqual([{ agentId: everest.id, reason: "mission_steps_done", issueId: missionId }]);
    expect(await svc.notifyStepProgress()).toEqual({ missions: 1, sent: 0 });
    expect(wakes).toHaveLength(1);
    const [after] = await ctx.db.select().from(approvals).where(eq(approvals.id, proposed.approvalId));
    expect((after!.payload as unknown as MissionPlanPayload).notifiedDoneKeys).toEqual(["requirements", "form", "appointment"]);
  });

  it("starts a mission from the person's own typed yes in the card's chat, and refuses anything else", async () => {
    const { companyId, john, everest } = await seed();
    const svc = service();
    const proposed = await svc.propose(companyId, everest.id, visaPlan(john));
    const app = agentApp(companyId, everest.id);
    const say = async (body: string, author: { userId?: string; agentId?: string }) => {
      clock = new Date(clock.getTime() + 60_000);
      const [comment] = await ctx.db.insert(issueComments).values({
        companyId, issueId: proposed.issueId, body, createdAt: clock, updatedAt: clock,
        authorUserId: author.userId ?? null, authorAgentId: author.agentId ?? null, authorType: author.agentId ? "agent" : "user",
      }).returning();
      return comment!.id;
    };
    const start = (commentId: string) => request(app).post(`/api/agents/me/missions/${proposed.approvalId}/start`).send({ commentId });
    // The card's own comment is stamped by the database clock, so replies must come after the real now.
    clock = new Date(Math.max(clock.getTime(), Date.now()));

    expect((await start(await say("yes but change step 2", { userId: john }))).status).toBe(422);
    expect((await start(await say("yes", { agentId: everest.id }))).status).toBe(422);
    const ok = await start(await say("Yes, go ahead", { userId: john }));
    expect(ok.status).toBe(200);
    expect(ok.body.missionIssueId).toBeTruthy();
    const [approval] = await ctx.db.select().from(approvals).where(eq(approvals.id, proposed.approvalId));
    expect(approval!.status).toBe("approved");
    expect(approval!.decidedByUserId).toBe(john);
    expect(approval!.decisionNote).toContain("Yes, go ahead");
    const again = await start(await say("yes", { userId: john }));
    expect(again.body).toMatchObject({ alreadyStarted: true, missionIssueId: ok.body.missionIssueId });
    expect(await ctx.db.select().from(issues).where(eq(issues.originKind, MISSION_ORIGIN_KIND))).toHaveLength(1);
  });

  it("reminds whoever does a person step the day before it is due, once, in the daytime, and lets steps go to another person", async () => {
    const { companyId, john, everest } = await seed();
    const ben = await addPerson(companyId, "Ben");
    const svc = service();
    const plan = visaPlan(john, {
      steps: [
        { key: "sign", title: "Sign the sponsor letter", owner: "person", userId: ben, dueDate: "2026-12-15", detail: "Print it, sign, scan.", after: [] },
        { key: "appointment", title: "Attend the appointment", owner: "person", dueDate: "2026-12-20", after: [] },
      ],
    });
    const stranger = await request(agentApp(companyId, everest.id)).post("/api/agents/me/missions").send({ ...plan, steps: [{ ...plan.steps[0], userId: "user-nobody" }] });
    expect(stranger.status).toBe(422);
    const proposed = await svc.propose(companyId, everest.id, plan);
    await ctx.db.update(approvals).set({ status: "approved" }).where(eq(approvals.id, proposed.approvalId));
    const [row] = await ctx.db.select().from(approvals).where(eq(approvals.id, proposed.approvalId));
    const applied = await svc.applyApproval(row!, john);
    const ids = (applied.payload as unknown as MissionPlanPayload).stepIssueIds!;
    const [sign] = await ctx.db.select().from(issues).where(eq(issues.id, ids.sign!));
    expect(sign!.assigneeUserId).toBe(ben);
    const [mission] = await ctx.db.select().from(issues).where(eq(issues.id, (applied.payload as unknown as MissionPlanPayload).missionIssueId!));
    expect(mission!.description).toContain("Sign the sponsor letter (Ben, by Tue 15 Dec)");

    const benChat = async () => {
      const [chat] = await ctx.db.select().from(issues).where(and(eq(issues.conversationAgentId, everest.id), eq(issues.conversationUserId, ben)));
      return chat ? (await ctx.db.select().from(issueComments).where(eq(issueComments.issueId, chat.id))).map((c) => c.body) : [];
    };
    clock = new Date("2026-12-14T03:00:00Z");
    await svc.notifyStepProgress();
    expect(await benChat()).toEqual([]);
    clock = new Date("2026-12-14T10:00:00Z");
    await svc.notifyStepProgress();
    expect(await benChat()).toEqual(["Reminder for Schengen visa for Paris.\nDue tomorrow: Sign the sponsor letter. Print it, sign, scan."]);
    await svc.notifyStepProgress();
    expect(await benChat()).toHaveLength(1);
    const [after] = await ctx.db.select().from(approvals).where(eq(approvals.id, proposed.approvalId));
    expect((after!.payload as unknown as MissionPlanPayload).remindedKeys).toEqual(["sign"]);
    expect((after!.payload as unknown as MissionPlanPayload).missionIssueId).toBeTruthy();
  });
});
