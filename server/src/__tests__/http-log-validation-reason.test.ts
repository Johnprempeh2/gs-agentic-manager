import { Writable } from "node:stream";
import express, { type RequestHandler } from "express";
import { DrizzleQueryError } from "drizzle-orm/errors";
import pino from "pino";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  HANDOFF_FILE_MAX_CHARS,
  checkMemoryImportSchema,
  confirmMemoryLinkLeadSchema,
  createMemoryRelationshipSchema,
  deleteMemoryRecordSchema,
  dismissMemoryLinkLeadSchema,
  importMemorySchema,
  memoryStewardActionSchema,
  reconcileHandoffFileSchema,
  resolveMemoryConflictSchema,
  retireMemoryRecordSchema,
  reviewMemoryRecordSchema,
  reviseMemoryRecordSchema,
  supersedeMemoryRecordSchema,
  syncMemorySchema,
  updateHandoffSchema,
} from "@greatstone/shared";
import { errorHandler } from "../middleware/error-handler.js";
import { HTTP_LOG_REDACT_PATHS } from "../middleware/http-log-redaction.js";
import { createHttpLogger } from "../middleware/logger.js";
import { validate } from "../middleware/validate.js";

const NOTE = "MADEUPNOTE the kettle is on the blue shelf";
const HANDOFF = "/api/companies/company-1/memory/handoff";

/** Posts `body` to a route behind the real logger and error handler; returns the one log line. */
async function logOf(path: string, body: object, handlers: RequestHandler[]) {
  const chunks: string[] = [];
  const stream = new Writable({ write(chunk, _encoding, callback) { chunks.push(chunk.toString()); callback(); } });
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use(createHttpLogger(pino({ redact: [...HTTP_LOG_REDACT_PATHS] }, stream)));
  app.use((req, _res, next) => {
    req.actor = { type: "board", userId: "user-1", source: "local_implicit" } as typeof req.actor;
    next();
  });
  app.post(path, ...handlers, (_req, res) => void res.json({ ok: true }));
  app.use(errorHandler);
  const res = await request(app).post(path).send(body);
  const line = chunks.join("");
  return { status: res.status, line, record: JSON.parse(line.trim()) };
}

describe("refused handoff writes (GRE-10669)", () => {
  it("logs why a too-long handoff file was refused, and none of its text", async () => {
    const text = `${NOTE}\n`.repeat(Math.ceil(HANDOFF_FILE_MAX_CHARS / NOTE.length));
    const { status, line, record } = await logOf(
      `${HANDOFF}/file`,
      { text, fileChangedAt: "2027-01-01T00:00:00.000Z", baseRevision: 0 },
      [validate(reconcileHandoffFileSchema)],
    );
    expect(status).toBe(400);
    expect(line).not.toContain("MADEUPNOTE");
    expect(record.reqBody).toBe("[REDACTED]");
    expect(record.validationIssues).toEqual([{ path: "text", code: "too_big" }]);
  });

  it("does the same for a refused handoff update", async () => {
    const { status, line, record } = await logOf(
      HANDOFF,
      { doing: NOTE, notes: NOTE.repeat(200), threads: [{ ref: NOTE }] },
      [validate(updateHandoffSchema)],
    );
    expect(status).toBe(400);
    expect(line).not.toContain("MADEUPNOTE");
    expect(record.reqBody).toBe("[REDACTED]");
    expect(record.validationIssues).toEqual(
      expect.arrayContaining([
        { path: "notes", code: "too_big" },
        { path: "threads.0.ref", code: expect.any(String) },
      ]),
    );
  });

  it.each([HANDOFF, `${HANDOFF}/file`])("keeps note text out of the log when the database write fails on %s", async (path) => {
    const { status, line, record } = await logOf(path, { text: NOTE }, [
      (_req, _res, next) =>
        next(new DrizzleQueryError("insert into memory_records values ($1)", [NOTE], Object.assign(new Error("lost"), { code: "08006" }))),
    ]);
    expect(status).toBe(500);
    expect(line).not.toContain("MADEUPNOTE");
    expect(record.errorContext.message).toBe("Failed query");
    expect(record.err.code).toBe("08006");
    expect(record.err.stack).toContain("at ");
  });
});

describe("refused memory writes (GRE-10675)", () => {
  const memory = "/api/companies/company-1/memory";
  const record = `${memory}/records/record-1`;
  const long = NOTE.repeat(500);
  const entries = [{ sourceId: "made-up-1", title: NOTE, content: long }];
  const tooLong = (path: string) => ({ path, code: "too_big" });
  const writes: [string, z.ZodType, object, { path: string; code: string }][] = [
    [`${memory}/sync`, syncMemorySchema, { entries }, tooLong("entries.0.content")],
    [`${memory}/import`, importMemorySchema, { entries }, tooLong("entries.0.content")],
    [`${memory}/import/check`, checkMemoryImportSchema, { entries }, tooLong("entries.0.content")],
    [`${record}/revise`, reviseMemoryRecordSchema, { title: NOTE, content: long, reason: NOTE }, tooLong("content")],
    [
      `${record}/steward-action`,
      memoryStewardActionSchema,
      { action: "edit_and_confirm", title: NOTE, content: long, reason: NOTE },
      tooLong("content"),
    ],
    [`${record}/review`, reviewMemoryRecordSchema, { reason: long }, tooLong("reason")],
    [`${record}/supersede`, supersedeMemoryRecordSchema, { reason: long }, tooLong("reason")],
    [`${record}/retire`, retireMemoryRecordSchema, { reason: long }, tooLong("reason")],
    [`${record}/delete`, deleteMemoryRecordSchema, { reason: long }, tooLong("reason")],
    [`${memory}/relationships`, createMemoryRelationshipSchema, { note: long }, tooLong("note")],
    [`${memory}/conflicts/conflict-1/resolve`, resolveMemoryConflictSchema, { reason: long }, tooLong("reason")],
    [`${memory}/link-leads/lead-1/confirm`, confirmMemoryLinkLeadSchema, { reason: long }, tooLong("reason")],
    [`${memory}/link-leads/lead-1/dismiss`, dismissMemoryLinkLeadSchema, { reason: long }, tooLong("reason")],
  ];

  it.each(writes)("logs why %s was refused, and none of its text", async (path, schema, body, issue) => {
    const { status, line, record } = await logOf(path, body, [validate(schema)]);
    expect(status).toBe(400);
    expect(line).not.toContain("MADEUPNOTE");
    expect(record.reqBody).toBe("[REDACTED]");
    expect(record.validationIssues).toContainEqual(issue);
  });

  it("still logs the body of a memory write that holds no memory text", async () => {
    const body = { enabled: "made-up" };
    const { record } = await logOf(`${memory}/settings`, body, [validate(z.object({ enabled: z.boolean() }))]);
    expect(record.reqBody).toEqual(body);
  });
});

describe("validation reason on ordinary routes (GRE-10669)", () => {
  const path = "/api/companies/company-1/widgets";
  const schema = z.object({ kind: z.enum(["a", "b"]), sizes: z.record(z.string(), z.number()) }).strict();

  it("logs path and code, never the value, the message or a free-form key", async () => {
    const { status, record } = await logOf(
      path,
      { kind: "made-up kind", sizes: { "someone@example.com": "made-up size" }, "made-up field": 1 },
      [validate(schema)],
    );
    expect(status).toBe(400);
    expect(record.validationIssues).toEqual([
      { path: "kind", code: "invalid_value" },
      { path: "sizes.[key]", code: "invalid_type" },
      { path: "", code: "unrecognized_keys" },
    ]);
  });

  it("logs at most 20 issues", async () => {
    const { record } = await logOf(path, { items: Array(500).fill("x") }, [validate(z.object({ items: z.array(z.number()) }))]);
    expect(record.validationIssues).toHaveLength(20);
  });

  it("still logs an ordinary failed request's body unchanged", async () => {
    const body = { kind: "made-up kind", sizes: { small: 1 } };
    const { record } = await logOf(path, body, [validate(schema)]);
    expect(record.reqBody).toEqual(body);

    const refused = await logOf(path, body, [(_req, res) => void res.status(409).json({ error: "no" })]);
    expect(refused.record.reqBody).toEqual(body);
    expect(refused.record).not.toHaveProperty("validationIssues");
  });

  it("adds nothing on a credential route", async () => {
    const { record } = await logOf("/api/companies/company-1/mailboxes", { kind: "made-up" }, [validate(schema)]);
    expect(record).not.toHaveProperty("validationIssues");
  });
});
