import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { nonApiWriteNotFound } from "../app.js";

// Mirrors the tail of createApp: the /api 404, the SPA fallback, then the hint.
function createTestApp() {
  const app = express();
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found" });
  });
  app.get(/.*/, (_req, res) => {
    res.status(200).type("html").send("<!doctype html><div id=root></div>");
  });
  app.use(nonApiWriteNotFound);
  return app;
}

describe("nonApiWriteNotFound (GRE-9000)", () => {
  it("answers a write without /api with a JSON hint naming the /api path", async () => {
    const res = await request(createTestApp())
      .post("/issues/x/comments")
      .send({ body: "hello" });
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(/application\/json/);
    expect(res.body).toEqual({
      error: "Not found. API paths start with /api/ (try /api/issues/x/comments).",
    });
  });

  it.each(["put", "patch", "delete"] as const)("covers %s", async (method) => {
    const res = await request(createTestApp())[method]("/issues/x");
    expect(res.status).toBe(404);
    expect(res.body.error).toContain("try /api/issues/x");
  });

  it("drops the query string from the hint", async () => {
    const res = await request(createTestApp()).post("/issues/x/comments?y=1");
    expect(res.body.error).toContain("try /api/issues/x/comments)");
  });

  it("still serves the UI for a GET of a UI path", async () => {
    const res = await request(createTestApp()).get("/GRE/issues/GRE-1");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
  });

  it("leaves the /api 404 unchanged", async () => {
    const res = await request(createTestApp()).post("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "API route not found" });
  });

  it("is wired after the UI routes and before the error handler", () => {
    const source = readFileSync(new URL("../app.ts", import.meta.url), "utf8");
    const hint = source.indexOf("app.use(nonApiWriteNotFound);");
    expect(hint).toBeGreaterThan(source.indexOf("app.use(vite.middlewares);"));
    expect(hint).toBeGreaterThan(source.indexOf('app.use("/api", api);'));
    expect(hint).toBeLessThan(source.indexOf("app.use(errorHandler);"));
  });
});
