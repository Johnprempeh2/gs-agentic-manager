// Run: node cli/node_modules/tsx/dist/cli.mjs --test scripts/client-instance/server-log.test.ts
import assert from "node:assert/strict";
import { closeSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { LOG_MAX_BYTES, openServerLog, serverLogStatusLine } from "./server-log.js";

const base = mkdtempSync(path.join(process.env.GSAM_RUN_SCRATCH_DIR ?? tmpdir(), "server-log-test-"));
after(() => rmSync(base, { recursive: true, force: true }));

let n = 0;
function logIn(): string {
  n += 1;
  return path.join(base, `case-${n}`, "server.log");
}
function setup(file: string, files: Record<string, string>, mode = 0o644) {
  const dir = path.dirname(file);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(path.join(dir, name), body, { mode });
}
const mode = (file: string) => statSync(file).mode & 0o777;
const open = (file: string, max: number) => closeSync(openServerLog(file, max));

test("a log at the limit is kept; one byte over moves to server.log.1", () => {
  const file = logIn();
  setup(file, { "server.log": "x".repeat(10) });
  open(file, 10);
  assert.equal(readFileSync(file, "utf8"), "x".repeat(10));
  assert.equal(existsSync(`${file}.1`), false);

  writeFileSync(file, "y".repeat(11));
  open(file, 10);
  assert.equal(readFileSync(`${file}.1`, "utf8"), "y".repeat(11));
  assert.equal(readFileSync(file, "utf8"), "");
});

test("rotation keeps 3 old logs and drops the oldest", () => {
  const file = logIn();
  setup(file, { "server.log": "now-over", "server.log.1": "one", "server.log.2": "two", "server.log.3": "three" });
  open(file, 4);
  assert.equal(readFileSync(`${file}.1`, "utf8"), "now-over");
  assert.equal(readFileSync(`${file}.2`, "utf8"), "one");
  assert.equal(readFileSync(`${file}.3`, "utf8"), "two");
  assert.equal(existsSync(`${file}.4`), false);
  assert.equal(readFileSync(file, "utf8"), "");
});

test("rotation with a gap in old logs does not lose any", () => {
  const file = logIn();
  setup(file, { "server.log": "over", "server.log.2": "two" });
  open(file, 1);
  assert.equal(readFileSync(`${file}.1`, "utf8"), "over");
  assert.equal(existsSync(`${file}.2`), false);
  assert.equal(readFileSync(`${file}.3`, "utf8"), "two");
});

test("a new log is made with mode 0600", () => {
  const file = logIn();
  setup(file, {});
  const fd = openServerLog(file);
  writeSync(fd, "line\n");
  closeSync(fd);
  assert.equal(mode(file), 0o600);
  assert.equal(readFileSync(file, "utf8"), "line\n");
});

test("an old 644 log and old 644 rotated logs become 0600; the log is appended to", () => {
  const file = logIn();
  setup(file, { "server.log": "old\n", "server.log.1": "a", "server.log.3": "c" }, 0o644);
  const fd = openServerLog(file);
  writeSync(fd, "new\n");
  closeSync(fd);
  assert.equal(readFileSync(file, "utf8"), "old\nnew\n");
  for (const f of [file, `${file}.1`, `${file}.3`]) assert.equal(mode(f), 0o600, f);
});

test("the default limit is 50 MB", () => {
  assert.equal(LOG_MAX_BYTES, 50 * 1024 * 1024);
});

test("status shows the log size and the old logs", () => {
  const file = logIn();
  setup(file, {});
  assert.match(serverLogStatusLine(file), /^server log: none at /);
  setup(file, { "server.log": "x".repeat(2048) });
  assert.equal(serverLogStatusLine(file), "server log: 2.0 KB; rotates on start when over 50.0 MB");
  setup(file, { "server.log": "x".repeat(100), "server.log.1": "x".repeat(3 * 1024 * 1024) });
  assert.equal(serverLogStatusLine(file), "server log: 100 B, 1 old (3.0 MB); rotates on start when over 50.0 MB");
});
