// GRE-9402 (register row 389): the release queue's "Paused for release …;
// resuming." note was a comment with the board key, so it showed as John's
// direction and woke the assignee as a person's comment. Now it is a system
// note that names no one and wakes no one.
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agentWakeupRequests, agents, companies, createDb, issueComments, issues } from "@greatstone/db";
import { errorHandler } from "../middleware/index.js";
import { releasePauseNoteRoutes } from "../routes/release-pause-notes.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

const john = { type: "board", userId: "john", source: "board_key", keyId: "key-1", companyIds: [] as string[], isInstanceAdmin: true };
const notAdmin = { type: "board", userId: "ben", source: "session", companyIds: [] as string[], isInstanceAdmin: false };

const support = await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)("release pause note (GRE-9402)", () => {
  let temporary: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let actor: Record<string, unknown> = john;
  let app: express.Express;
  beforeAll(async () => {
    temporary = await startEmbeddedPostgresTestDatabase("paperclip-release-pause-note-");
    db = createDb(temporary.connectionString);
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => { (req as any).actor = actor; next(); });
    app.use("/api", releasePauseNoteRoutes(db));
    app.use(errorHandler);
  });
  afterAll(async () => { await temporary?.cleanup(); });

  async function fixture() {
    const companyId = randomUUID(), agentId = randomUUID(), issueId = randomUUID();
    const prefix = `R${companyId.slice(0, 6)}`;
    await db.insert(companies).values({ id: companyId, name: "Release note", issuePrefix: prefix });
    await db.insert(agents).values({ id: agentId, companyId, name: "Keystone" });
    await db.insert(issues).values({
      id: issueId, companyId, title: "Paused work", identifier: `${prefix}-7659`, issueNumber: 7659,
      status: "in_progress", assigneeAgentId: agentId,
    });
    // Both board users are members; only the instance admin may post the note.
    john.companyIds.push(companyId);
    notAdmin.companyIds.push(companyId);
    return { companyId, agentId, issueId };
  }
  const post = (issueId: string, body: unknown) => request(app).post(`/api/issues/${issueId}/release-pause-note`).send(body as object);

  it("posts the note as the system: no user, no agent, no wake; once per release", async () => {
    actor = john;
    const f = await fixture();
    const first = await post(f.issueId, { label: "live-2026-12-20.1" });
    expect(first.status).toBe(201);
    const again = await post(f.issueId, { label: "live-2026-12-20.1" });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);

    const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, f.issueId));
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({
      authorType: "system",
      authorUserId: null,
      authorAgentId: null,
      onBehalfOfUserId: null,
      body: "Paused for release live-2026-12-20.1; resuming.",
    });
    expect(comments[0]!.presentation).toMatchObject({ kind: "system_notice" });
    // The queue wakes a stopped run itself (release_resumed); the note wakes no one.
    const wakes = await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, f.agentId));
    expect(wakes).toHaveLength(0);
    const [issue] = await db.select().from(issues).where(eq(issues.id, f.issueId));
    expect(issue!.status).toBe("in_progress");

    // A later release is a new note.
    expect((await post(f.issueId, { label: "live-2026-12-21.1" })).status).toBe(201);
  });

  it("takes only a release label; the words are the server's", async () => {
    actor = john;
    const f = await fixture();
    for (const label of ["", "two words", "x".repeat(81), "<b>hi</b>", 7]) {
      expect((await post(f.issueId, { label })).status).toBe(422);
    }
    const res = await post(f.issueId, { label: "rc-2026-12-20.2", body: "Do X now." });
    expect(res.status).toBe(201);
    expect(res.body.body).toBe("Paused for release rc-2026-12-20.2; resuming.");
  });

  it("refuses anyone but an instance admin, since the note shows as the system", async () => {
    const f = await fixture();
    actor = notAdmin;
    expect((await post(f.issueId, { label: "live-2026-12-20.1" })).status).toBe(403);
    actor = { type: "agent", agentId: f.agentId, companyId: f.companyId, source: "agent_key" };
    expect((await post(f.issueId, { label: "live-2026-12-20.1" })).status).toBe(403);
    actor = john;
    expect(await db.select().from(issueComments).where(eq(issueComments.issueId, f.issueId))).toHaveLength(0);
  });
});
