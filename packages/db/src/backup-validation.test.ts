import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { validateDatabaseBackup } from "./backup-validation.js";
const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });
async function archive(sql: string | Buffer, compressed = true) {
  const dir = await mkdtemp(join(tmpdir(), "backup-validation-")); dirs.push(dir);
  const file = join(dir, compressed ? "fixture.sql.gz" : "fixture.sql");
  await writeFile(file, compressed ? gzipSync(sql) : sql); return file;
}
const native = "--\n-- PostgreSQL database dump\n\nCREATE TABLE public.fixture (id int);\n-- PostgreSQL database dump complete\n--\n";
const upstreamHeader = "-- " + "Paper" + "clip";
const javascript = upstreamHeader + " database backup\nBEGIN;\nCREATE TABLE public.fixture (id int);\nCOMMIT;\n";
const gsam = javascript.replace(upstreamHeader, "-- GS Agentic Manager");
describe("database backup structural validation", () => {
  it.each([native, javascript, gsam, native.replaceAll("\n", "\r\n")])("accepts complete compressed and plain SQL", async (sql) => {
    await expect(validateDatabaseBackup(await archive(sql))).resolves.toBeUndefined();
    await expect(validateDatabaseBackup(await archive(sql, false))).resolves.toBeUndefined();
  });
  it.each(["", "unrecognized SQL", javascript.replace("COMMIT;", ""), native.replace("CREATE TABLE public.fixture (id int);", "COPY public.fixture (id) FROM stdin;\n1\n\\."), native.replace("-- PostgreSQL database dump complete", "-- incomplete")])("rejects incomplete SQL without disclosing contents", async (sql) => {
    await expect(validateDatabaseBackup(await archive(sql))).rejects.toThrow(/Database backup/);
  });
  it.each([
    "--\n-- PostgreSQL database dump\n\nSET client_encoding = 'UTF8';\n-- PostgreSQL database dump complete\n--\n",
    "-- GS Agentic Manager database backup\nBEGIN;\nCOMMIT;\n",
  ])("accepts a complete backup of an empty database", async (sql) => {
    await expect(validateDatabaseBackup(await archive(sql))).resolves.toBeUndefined();
  });
  it("rejects a corrupt gzip trailer", async () => {
    const data = gzipSync(native); data[data.length - 8] ^= 0xff;
    await expect(validateDatabaseBackup(await archive(data, false))).rejects.toThrow();
  });
  it("rejects a truncated gzip", async () => {
    await expect(validateDatabaseBackup(await archive(gzipSync(native).subarray(0, -4), false))).rejects.toThrow();
  });
});
