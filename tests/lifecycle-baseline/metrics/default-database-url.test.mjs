// GRE-8206: the metrics report says which database it read, and a refused
// login names the two ways to choose another one.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { formatSource, isLoginFailure, loginFailureMessage, resolveMetricsDatabase } from "./default-database-url.mjs";

const scratch = mkdtempSync(join(tmpdir(), "gsam-metrics-source-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

function instance(name, { port, password } = {}) {
  const home = join(scratch, name);
  const dir = join(home, "instances", "default");
  mkdirSync(join(dir, "secrets"), { recursive: true });
  if (port != null) writeFileSync(join(dir, "config.json"), JSON.stringify({ database: { embeddedPostgresPort: port } }));
  if (password != null) writeFileSync(join(dir, "secrets", "embedded-postgres.password"), `${password}\n`);
  return { home, dir };
}

test("default instance: source names home, instance, host:port and password file, never the password", () => {
  const { home, dir } = instance("live", { port: 54330, password: "s3cret/pw" });
  const { url, source } = resolveMetricsDatabase({ env: { GSAM_HOME: home } });
  assert.equal(url, "postgres://paperclip:s3cret%2Fpw@127.0.0.1:54330/paperclip");
  assert.deepEqual(source, {
    origin: "default instance",
    home,
    instanceId: "default",
    hostPort: "127.0.0.1:54330",
    passwordFile: join(dir, "secrets", "embedded-postgres.password"),
    host: "127.0.0.1",
    database: "paperclip",
  });
  assert.doesNotMatch(JSON.stringify(source), /s3cret/);
  assert.match(formatSource(source), new RegExp(`127\\.0\\.0\\.1:54330/paperclip · instance ${dir} \\(default instance\\)`));
});

test("default instance with no config or password file: port 54329 and the fixed password", () => {
  const { home } = instance("fresh");
  const { url, source } = resolveMetricsDatabase({ env: { GSAM_HOME: home, GSAM_INSTANCE_ID: "default" } });
  assert.equal(url, "postgres://paperclip:paperclip@127.0.0.1:54329/paperclip");
  assert.equal(source.hostPort, "127.0.0.1:54329");
  assert.equal(source.passwordFile, "none (fixed default password)");
});

test("a given URL is named by where it came from; the instance is unknown", () => {
  const { home } = instance("ignored", { port: 54330, password: "x" });
  const env = { GSAM_HOME: home, GSAM_METRICS_DATABASE_URL: "postgres://u:p@localhost:6000/metrics" };
  const fromEnv = resolveMetricsDatabase({ env });
  assert.equal(fromEnv.url, env.GSAM_METRICS_DATABASE_URL);
  assert.deepEqual(fromEnv.source, {
    origin: "GSAM_METRICS_DATABASE_URL",
    home: null,
    instanceId: null,
    hostPort: "localhost:6000",
    passwordFile: null,
    host: "localhost",
    database: "metrics",
  });
  const fromFlag = resolveMetricsDatabase({ flagUrl: "postgres://u:p@127.0.0.1/other", env });
  assert.equal(fromFlag.source.origin, "--database-url");
  assert.equal(fromFlag.source.hostPort, "127.0.0.1:5432");
  assert.match(formatSource(fromFlag.source), /password from the URL/);
});

test("a refused login names GSAM_HOME and --database-url", () => {
  const { source } = resolveMetricsDatabase({ env: { GSAM_HOME: instance("wrong", { password: "pw" }).home } });
  const error = Object.assign(new Error('password authentication failed for user "paperclip"'), { code: "28P01" });
  assert.equal(isLoginFailure(error), true);
  assert.equal(isLoginFailure(Object.assign(new Error("refused"), { code: "ECONNREFUSED" })), true);
  assert.equal(isLoginFailure(Object.assign(new Error("syntax"), { code: "42601" })), false);
  const message = loginFailureMessage(source, error);
  assert.match(message, /Could not log in to 127\.0\.0\.1:54329\/paperclip/);
  assert.match(message, /GSAM_HOME=/);
  assert.match(message, /--database-url/);
  assert.doesNotMatch(message, /:pw@/);
});
