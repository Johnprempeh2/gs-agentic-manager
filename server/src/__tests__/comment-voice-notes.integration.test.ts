import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agents, companies, createDb, issues } from "@greatstone/db";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { createLocalDiskStorageProvider } from "../storage/local-disk-provider.js";
import { createStorageService } from "../storage/service.js";
import { issueRoutes } from "../routes/issues.js";
import { errorHandler } from "../middleware/index.js";
import { VOICE_NOTE_UNTRANSCRIBED_LINE } from "../services/voice-calls/voice-notes.js";

// Only dispatch is replaced: real HTTP, storage and comments, but no agent launches.
vi.mock("../services/heartbeat.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/heartbeat.js")>()),
  heartbeatService: () => ({
    wakeup: async () => null,
    getRun: async () => null,
    getActiveRunForAgent: async () => null,
    reportRunActivity: async () => undefined,
  }),
}));

/** The start of an iPhone recording: an MP4 "ftyp" box with the M4A brand. */
const M4A = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from("ftypM4A ", "ascii"),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from("M4A isom", "ascii"),
  Buffer.alloc(64, 1),
]);

describe("voice notes left on a task comment (GRE-9045)", () => {
  let temporary: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let root: string;
  let storage: ReturnType<typeof createStorageService>;
  let companyId: string;
  let issueId: string;
  let fixtureNumber = 0;
  const transcribe = vi.fn(async (_audio: Buffer, _contentType: string): Promise<string | null> => "Ben, please send the signed contract today.");

  beforeAll(async () => {
    temporary = await startEmbeddedPostgresTestDatabase("comment-voice-notes-");
    db = createDb(temporary.connectionString);
    root = await mkdtemp(path.join(tmpdir(), "comment-voice-notes-"));
    storage = createStorageService(createLocalDiskStorageProvider(path.join(root, "storage")));
  }, 90_000);
  afterAll(async () => {
    await temporary?.cleanup();
    if (root) await rm(root, { recursive: true, force: true });
  });
  beforeEach(async () => {
    transcribe.mockClear();
    companyId = randomUUID();
    issueId = randomUUID();
    const agentId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Voice note fixture", issuePrefix: `VN${++fixtureNumber}`, issueCounter: 1 });
    await db.insert(agents).values({
      id: agentId, companyId, name: "Reader", adapterType: "paperclip_runner",
      adapterConfig: { provider: "codex" }, runtimeConfig: {}, status: "active",
    });
    await db.insert(issues).values({
      id: issueId, companyId, title: "Contract", issueNumber: 1,
      identifier: `VN${fixtureNumber}-1`, status: "todo", assigneeAgentId: agentId,
    });
  });

  function app() {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      req.actor = { type: "board", userId: "local-board", source: "local_implicit", companyIds: [companyId], isInstanceAdmin: false };
      next();
    });
    server.use("/api", issueRoutes(db, storage, { transcribeVoiceNote: transcribe }));
    server.use(errorHandler);
    return server;
  }

  async function commentBody(commentId: string) {
    const res = await request(app()).get(`/api/issues/${issueId}/comments`);
    expect(res.status).toBe(200);
    return (res.body as Array<{ id: string; body: string }>).find((comment) => comment.id === commentId)?.body;
  }

  /** The phone app: the comment first, then the m4a bound to it. */
  async function postFromPhone() {
    const comment = await request(app()).post(`/api/issues/${issueId}/comments`).send({ body: "🎤 Voice note" });
    expect(comment.status, JSON.stringify(comment.body)).toBe(201);
    const upload = await request(app())
      .post(`/api/companies/${companyId}/issues/${issueId}/attachments`)
      .field("issueCommentId", comment.body.id)
      .attach("file", M4A, { filename: "voice-note.m4a", contentType: "audio/mp4" });
    expect(upload.status, JSON.stringify(upload.body)).toBe(201);
    expect(upload.body.issueCommentId).toBe(comment.body.id);
    return comment.body.id as string;
  }

  it("writes out an m4a voice note posted from the phone app, and agents read it from the comments API", async () => {
    const commentId = await postFromPhone();
    await vi.waitFor(async () =>
      expect(await commentBody(commentId)).toBe('🎤 Voice note\n\nVoice note, transcribed: "Ben, please send the signed contract today."'),
    );
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(transcribe.mock.calls[0]![0]).toEqual(M4A);
    expect(transcribe.mock.calls[0]![1]).toBe("audio/mp4");
  });

  it("says so in one line when the note cannot be transcribed", async () => {
    transcribe.mockRejectedValueOnce(new Error("The voice service is not running"));
    const commentId = await postFromPhone();
    await vi.waitFor(async () => expect(await commentBody(commentId)).toBe(`🎤 Voice note\n\n${VOICE_NOTE_UNTRANSCRIBED_LINE}`));
  });

  it.each(["post", "patch"] as const)("writes out a voice note uploaded first and then attached to a board %s comment", async (method) => {
    const upload = await request(app())
      .post(`/api/companies/${companyId}/issues/${issueId}/attachments`)
      .attach("file", M4A, { filename: "voice-note.m4a", contentType: "audio/mp4" });
    expect(upload.status).toBe(201);
    const response = method === "post"
      ? await request(app()).post(`/api/issues/${issueId}/comments`).send({ body: "Listen to this", attachmentIds: [upload.body.id] })
      : await request(app()).patch(`/api/issues/${issueId}`).send({ comment: "Listen to this", attachmentIds: [upload.body.id] });
    expect(response.status, JSON.stringify(response.body)).toBe(method === "post" ? 201 : 200);
    const attachments = await request(app()).get(`/api/issues/${issueId}/attachments`);
    const commentId = (attachments.body as Array<{ id: string; issueCommentId: string }>).find((a) => a.id === upload.body.id)!.issueCommentId;
    await vi.waitFor(async () =>
      expect(await commentBody(commentId)).toBe('Listen to this\n\nVoice note, transcribed: "Ben, please send the signed contract today."'),
    );
  });

  it("leaves comments with no audio alone", async () => {
    const comment = await request(app()).post(`/api/issues/${issueId}/comments`).send({ body: "Plain words" });
    const upload = await request(app())
      .post(`/api/companies/${companyId}/issues/${issueId}/attachments`)
      .field("issueCommentId", comment.body.id)
      .attach("file", Buffer.from("notes"), { filename: "notes.txt", contentType: "text/plain" });
    expect(upload.status).toBe(201);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await commentBody(comment.body.id)).toBe("Plain words");
    expect(transcribe).not.toHaveBeenCalled();
  });
});
