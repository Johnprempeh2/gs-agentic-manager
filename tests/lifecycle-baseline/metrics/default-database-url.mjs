// The default metrics database: the embedded Postgres of one local instance,
// <GSAM_HOME>/instances/<GSAM_INSTANCE_ID>/ (default ~/.gsam, "default").
// Its port is the instance's config.json `database.embeddedPostgresPort`
// (54329 when unset), and its password is the random one the server keeps in
// <instance>/secrets/embedded-postgres.password (GRE-930). An instance whose
// server has not started on that version yet still uses the old fixed one.
//
// GRE-8206: every report says which database it read (`source` in the report,
// printed on stdout), so a number can be traced to its instance.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const DEFAULT_PORT = 54329;

function readPort(configFile) {
  if (!existsSync(configFile)) return DEFAULT_PORT;
  try {
    const port = JSON.parse(readFileSync(configFile, "utf8"))?.database?.embeddedPostgresPort;
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT;
  } catch {
    return DEFAULT_PORT;
  }
}

// The instance the default URL points at, and where its password came from.
export function defaultDatabase(env = process.env) {
  const home = env.GSAM_HOME?.trim()
    ? resolve(env.GSAM_HOME.trim().replace(/^~(?=$|\/)/, homedir()))
    : join(homedir(), ".gsam");
  const instanceId = env.GSAM_INSTANCE_ID?.trim() || "default";
  const instanceDir = join(home, "instances", instanceId);
  const port = readPort(join(instanceDir, "config.json"));
  const file = join(instanceDir, "secrets", "embedded-postgres.password");
  const passwordFile = existsSync(file) ? file : null;
  const password = passwordFile ? readFileSync(file, "utf8").trim() : "paperclip";
  return {
    url: `postgres://paperclip:${encodeURIComponent(password)}@127.0.0.1:${port}/paperclip`,
    home,
    instanceId,
    passwordFile,
  };
}

export function defaultDatabaseUrl(env = process.env) {
  return defaultDatabase(env).url;
}

// Picks the database URL (--database-url, then $GSAM_METRICS_DATABASE_URL, then
// the default instance) and describes it without the password. `home`,
// `instanceId` and `passwordFile` are null when a URL was given: the collector
// cannot tell which instance that URL belongs to.
export function resolveMetricsDatabase({ flagUrl = null, env = process.env } = {}) {
  const given = flagUrl ?? env.GSAM_METRICS_DATABASE_URL ?? null;
  const origin = flagUrl != null ? "--database-url" : given != null ? "GSAM_METRICS_DATABASE_URL" : "default instance";
  const instance = given == null ? defaultDatabase(env) : null;
  const url = given ?? instance.url;
  const parsed = new URL(url);
  return {
    url,
    source: {
      origin,
      home: instance?.home ?? null,
      instanceId: instance?.instanceId ?? null,
      hostPort: `${parsed.hostname}:${parsed.port || "5432"}`,
      passwordFile: instance ? instance.passwordFile ?? "none (fixed default password)" : null,
      host: parsed.hostname,
      database: parsed.pathname.slice(1),
    },
  };
}

export function formatSource(source) {
  const where = source.home == null ? source.origin : `${join(source.home, "instances", source.instanceId)} (${source.origin})`;
  return `Database: ${source.hostPort}/${source.database} · instance ${where} · password ${source.passwordFile ?? "from the URL"}`;
}

// Postgres refuses a login with 28P01 (wrong password) or 28000 (no such role);
// a closed port gives ECONNREFUSED. Both mean the collector reached the wrong
// database, so the message names the two ways to choose the right one.
export function isLoginFailure(error) {
  return ["28P01", "28000", "ECONNREFUSED"].includes(error?.code);
}

export function loginFailureMessage(source, error) {
  return [
    `Could not log in to ${source.hostPort}/${source.database}: ${error?.message ?? error}`,
    formatSource(source),
    "Point the collector at the instance you mean to measure:",
    "  GSAM_HOME=<dir holding instances/> [GSAM_INSTANCE_ID=<id>] pnpm metrics:collect",
    "  pnpm metrics:collect --database-url postgres://paperclip:<password>@127.0.0.1:<port>/paperclip",
    "See tests/lifecycle-baseline/metrics/README.md, \"Which database\".",
  ].join("\n");
}
