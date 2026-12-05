import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRuntimeStore, type AcpSessionRecord } from "acpx/runtime";
import { afterEach, describe, expect, it, vi } from "vitest";

// acpx 0.12.0 named its atomic-write temp files `<file>.<pid>.<ms>.tmp`, so two saves of one session in the
// same millisecond shared a temp file and the second rename failed with ENOENT (run 780b7aec, GRE-7345).
// patches/acpx@0.12.0.patch adds a randomUUID() part to each name.

function record(lastSeq: number): AcpSessionRecord {
  return {
    schema: "acpx.session.v1",
    acpxRecordId: "same-ms-record",
    acpSessionId: "same-ms-session",
    agentCommand: "fixture-provider",
    cwd: "/fixture/project",
    createdAt: "2026-12-05T00:00:00.000Z",
    lastUsedAt: "2026-12-05T00:00:01.000Z",
    lastSeq,
    eventLog: { active_path: "/fixture/events.jsonl", segment_count: 1, max_segment_bytes: 1024, max_segments: 2 },
    messages: [],
    updated_at: "2026-12-05T00:00:01.000Z",
    cumulative_token_usage: {},
    request_token_usage: {},
  };
}

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe("acpx session temp file names", () => {
  it("lets concurrent saves of one session in the same millisecond all succeed", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "acpx-same-ms-")); directories.push(stateDir);
    const store = createRuntimeStore({ stateDir });
    vi.spyOn(Date, "now").mockReturnValue(1_796_292_628_942);

    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, seq) => store.save(record(seq))));

    expect(results.filter(result => result.status === "rejected")).toEqual([]);
    const sessionDir = join(stateDir, "sessions");
    expect(await readdir(sessionDir)).toEqual(["same-ms-record.json"]);
    expect(JSON.parse(await readFile(join(sessionDir, "same-ms-record.json"), "utf8"))).toMatchObject({ acpx_record_id: "same-ms-record" });
  });

  it("adds a random part to every pid-and-millisecond temp name in the installed acpx", async () => {
    const dist = dirname(createRequire(import.meta.url).resolve("acpx/runtime"));
    const sources = await Promise.all((await readdir(dist)).filter(name => name.endsWith(".js")).map(name => readFile(join(dist, name), "utf8")));
    const tempNames = sources.flatMap(source => source.match(/`\$\{\w+\}\.\$\{process\.pid\}\.\$\{Date\.now\(\)\}[^`]*\.tmp`/g) ?? []);

    // runtime.js FileSessionStore.save, live-checkpoint writeSessionIndex and writeSessionRecord, flows (already random upstream).
    expect(tempNames).toHaveLength(4);
    for (const name of tempNames) expect(name).toContain(".${randomUUID()}.tmp");
  });
});
