import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { activityLog, agents, issues, personCalendars } from "@greatstone/db";
import { errorHandler } from "../middleware/index.js";
import { personCalendarRoutes } from "../routes/person-calendars.js";
import { calendarFetchUrl, calendarSource, MEETING_AUTOPILOT_ORIGIN_KIND, meetingAutopilotService, meetingsFrom } from "../services/meeting-autopilot.js";
import { icsOccurrences } from "../services/ics.js";
import { describeEmbeddedPostgres, resetCompanyIssueFixtures, seedCompanyWithBoardAccess, useEmbeddedPostgres } from "./helpers/route-test-harness.js";

const ICS = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT",
  "UID:acme-1",
  "DTSTART:20261211T100000Z",
  "DTEND:20261211T103000Z",
  "SUMMARY:Acme intro",
  "ORGANIZER;CN=John:mailto:john@greatstone.example",
  "ATTENDEE;CN=John:mailto:john@greatstone.example",
  "ATTENDEE;CN=Ben Ade:mailto:ben@acme.example",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:focus",
  "DTSTART:20261211T120000Z",
  "DTEND:20261211T140000Z",
  "SUMMARY:Focus time",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:gym",
  "DTSTART;VALUE=DATE:20261211",
  "SUMMARY:Flight to Accra",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

describe("meeting autopilot, pure parts", () => {
  it("keeps real meetings and drops holds, all-day entries and solo blocks", () => {
    const events = icsOccurrences(ICS, new Date("2026-12-11T00:00:00Z"), new Date("2026-12-12T00:00:00Z"));
    const meetings = meetingsFrom(events, "john@greatstone.example");
    expect(meetings.map((m) => m.title)).toEqual(["Acme intro"]);
    expect(meetings[0]!.key).toMatch(/^[0-9a-f]{24}$/);
  });

  it("fetches webcal as https and never shows the secret part of a link", () => {
    expect(calendarFetchUrl("webcal://p01-caldav.icloud.com/published/2/SECRET")).toBe("https://p01-caldav.icloud.com/published/2/SECRET");
    expect(calendarSource("https://calendar.google.com/calendar/ical/john%40x/private-abc123/basic.ics")).toBe("calendar.google.com");
  });
});

describeEmbeddedPostgres("meeting autopilot", () => {
  const ctx = useEmbeddedPostgres("gsam-meeting-autopilot-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(personCalendars);
      await db.delete(issues);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  let clock = new Date("2026-12-11T08:00:00Z");
  let body = ICS;
  let fetches = 0;
  const wakes: string[] = [];
  beforeEach(() => {
    clock = new Date("2026-12-11T08:00:00Z");
    body = ICS;
    fetches = 0;
    wakes.length = 0;
  });
  const service = () => meetingAutopilotService(ctx.db, {
    fetchCalendar: async () => { fetches += 1; return { status: 200, body }; },
    heartbeat: { wakeup: async (agentId) => { wakes.push(agentId); return null; } },
    assertMayMessage: async () => undefined,
    now: () => clock,
  });
  const at = (iso: string) => { clock = new Date(iso); };

  async function seed() {
    const { companyId, userId } = await seedCompanyWithBoardAccess(ctx.db, "Meetings");
    const [everest] = await ctx.db.insert(agents).values({ companyId, name: "Everest", role: "ceo", status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    return { companyId, userId, everest: everest! };
  }

  function agentApp(companyId: string, agentId: string) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = { type: "agent", agentId, companyId, source: "agent_key" };
      next();
    });
    app.use("/api", personCalendarRoutes(ctx.db, { service: service() }));
    app.use(errorHandler);
    return app;
  }

  it("connects a calendar, briefs before the meeting and offers the follow-up after, once each", async () => {
    const { companyId, userId, everest } = await seed();
    const app = agentApp(companyId, everest.id);
    const secret = "https://calendar.google.com/calendar/ical/john/private-abc123/basic.ics";
    const connected = await request(app).post("/api/agents/me/calendars").send({ userId, url: secret, leadMinutes: 15 });
    expect(connected.status).toBe(201);
    expect(connected.body).toMatchObject({ source: "calendar.google.com", upcoming: 1, status: "active" });
    expect(JSON.stringify(connected.body)).not.toContain("private-abc123");

    const upcoming = await request(app).get("/api/agents/me/calendars/upcoming?hours=12");
    expect(upcoming.body.map((m: { title: string }) => m.title)).toEqual(["Acme intro"]);

    expect(await service().sweep()).toEqual({ read: 0, failed: 0, briefs: 0, followUps: 0 });
    at("2026-12-11T09:46:00Z");
    expect(await service().sweep()).toEqual({ read: 1, failed: 0, briefs: 1, followUps: 0 });
    at("2026-12-11T09:50:00Z");
    expect(await service().sweep()).toMatchObject({ briefs: 0 });
    at("2026-12-11T10:40:00Z");
    expect(await service().sweep()).toMatchObject({ briefs: 0, followUps: 1 });
    at("2026-12-11T11:00:00Z");
    expect(await service().sweep()).toMatchObject({ followUps: 0 });

    const tasks = await ctx.db.select().from(issues).where(eq(issues.originKind, MEETING_AUTOPILOT_ORIGIN_KIND));
    expect(tasks.map((t) => t.title).sort()).toEqual(["Brief: Acme intro (Fri 10:00)", "Follow up: Acme intro (Fri 10:00)"]);
    const brief = tasks.find((t) => t.title.startsWith("Brief"))!;
    expect(brief.assigneeAgentId).toBe(everest.id);
    expect(brief.description).toContain("> With: John, Ben Ade");
    expect(brief.description).toContain("Your ask:");
    expect(brief.description).not.toContain("private-abc123");
    expect(wakes).toEqual([everest.id, everest.id]);
  });

  it("refuses a link that is not a calendar, and backs off when a connected one breaks", async () => {
    const { companyId, userId, everest } = await seed();
    const app = agentApp(companyId, everest.id);
    body = "<html>Sign in</html>";
    const bad = await request(app).post("/api/agents/me/calendars").send({ userId, url: "https://example.com/not-a-calendar" });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toContain("did not return a calendar");

    body = ICS;
    await request(app).post("/api/agents/me/calendars").send({ userId, url: "webcal://example.com/cal.ics" });
    body = "nope";
    at("2026-12-11T08:16:00Z");
    expect(await service().sweep()).toMatchObject({ read: 0, failed: 1 });
    const [row] = await ctx.db.select().from(personCalendars);
    expect(row!.failureCount).toBe(1);
    expect(row!.nextFetchAt.toISOString()).toBe("2026-12-11T08:46:00.000Z");
  });

  it("lets a person link their own calendar in the app, briefed by the lead agent, and unlink it", async () => {
    const { companyId, userId, everest } = await seed();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = {
        type: "board", userId, userName: null, userEmail: null, source: "session", isInstanceAdmin: false,
        companyIds: [companyId], memberships: [{ companyId, membershipRole: "owner", status: "active" }],
      };
      next();
    });
    app.use("/api", personCalendarRoutes(ctx.db, { service: service() }));
    app.use(errorHandler);

    expect((await request(app).get(`/api/companies/${companyId}/my-calendar`)).body).toEqual({ calendar: null });
    const linked = await request(app).put(`/api/companies/${companyId}/my-calendar`).send({ url: "https://calendar.google.com/x/private-zzz/basic.ics" });
    expect(linked.status).toBe(200);
    expect(linked.body.calendar).toMatchObject({ agentId: everest.id, userId, source: "calendar.google.com", upcoming: 1 });
    expect(JSON.stringify(linked.body)).not.toContain("private-zzz");
    // Linking again replaces, never duplicates.
    await request(app).put(`/api/companies/${companyId}/my-calendar`).send({ url: "https://outlook.office365.com/owa/calendar/abc/calendar.ics" });
    expect(await ctx.db.select().from(personCalendars)).toHaveLength(1);
    expect((await request(app).delete(`/api/companies/${companyId}/my-calendar`)).body).toEqual({ ok: true, removed: 1 });
    expect((await request(app).get(`/api/companies/${companyId}/my-calendar`)).body).toEqual({ calendar: null });
  });
});
