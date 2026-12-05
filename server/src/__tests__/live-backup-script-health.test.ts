import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { inspectLiveBackupHealth } from "../services/live-backup-health.js";

// GRE-7364: the nightly backup script and the /api/health reader, end to end. The script runs for real
// against a temp GSAM home with a stub database dump; the state file it writes goes straight into
// inspectLiveBackupHealth, with the same path and the same 30 hours the server uses (server/src/index.ts).
const REPO_SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../scripts");
const SCRIPT = path.join(REPO_SCRIPTS, "live-backup", "live-backup.sh");
const MAX_AGE_HOURS = 30;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

// The real greatstone-common.sh, with the database helpers replaced by a stub that writes a small dump.
function stubCommon(root: string) {
  const file = path.join(root, "common.sh");
  fs.writeFileSync(
    file,
    `. "${path.join(REPO_SCRIPTS, "greatstone-common.sh")}"
live_database_url() { [[ "\${STUB_DB_DOWN:-0}" == 1 ]] && return 1; printf 'postgres://paperclip@127.0.0.1:1/paperclip\\n'; }
live_database_password() { printf 'synthetic\\n'; }
gs_tools_installed() { return 0; }
gs_db() {
  local dir="" prefix=""
  while [[ $# -gt 0 ]]; do case "$1" in --dir) dir="$2"; shift;; --prefix) prefix="$2"; shift;; esac; shift; done
  local f="$dir/$prefix-$(date +%Y%m%d-%H%M%S).sql.gz"
  printf 'synthetic dump\\n' | gzip > "$f"
  printf '%s\\n' "$f"
}
`,
  );
  return file;
}

function liveHost() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "live-backup-script-"));
  roots.push(root);
  const gsamRoot = path.join(root, "GSAM");
  const instance = path.join(gsamRoot, "data", "instances", "default");
  fs.mkdirSync(path.join(instance, "data", "storage", "company-1"), { recursive: true });
  fs.mkdirSync(path.join(instance, "secrets"), { recursive: true });
  fs.writeFileSync(path.join(instance, "data", "storage", "company-1", "logo.png"), "synthetic image");
  fs.writeFileSync(path.join(instance, "secrets", "master.key"), "synthetic-master-key\n", { mode: 0o600 });
  // The USB drive, plugged in and marked by install.
  const offsite = path.join(root, "mnt", "d", "GSAM-offsite");
  fs.mkdirSync(offsite, { recursive: true });
  fs.writeFileSync(path.join(offsite, ".gsam-offsite"), "marked\n");
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: root,
    GSAM_ROOT: gsamRoot,
    LIVE_BACKUP_COMMON: stubCommon(root),
    LIVE_BACKUP_DEST: path.join(root, "win", "GSAM-backups"),
    LIVE_BACKUP_KEY_FILE: path.join(root, "home", ".config", "gsam-live-backup", "backup.key"),
    LIVE_BACKUP_OFFSITE_DIR: offsite,
    LIVE_BACKUP_OFFSITE_SEARCH: path.join(root, "mnt"),
    LIVE_BACKUP_LOG: "-",
  };
  return {
    backupDir: env.LIVE_BACKUP_DEST!,
    // Where the server looks: <instance root>/data/health/live-backup.json.
    stateFile: path.join(instance, "data", "health", "live-backup.json"),
    run: (extra: NodeJS.ProcessEnv = {}) =>
      spawnSync("bash", [SCRIPT, "run"], { env: { ...env, ...extra }, encoding: "utf8", timeout: 60_000 }),
  };
}

function health(stateFile: string, now = new Date()) {
  return inspectLiveBackupHealth({ stateFile, maxAgeHours: MAX_AGE_HOURS, now });
}

describe.skipIf(process.platform === "win32")("nightly backup script -> /api/health liveBackup", () => {
  it("is not_configured before the script has ever run (the live state on 5 Dec 2026)", () => {
    const host = liveHost();
    expect(health(host.stateFile).status).toBe("not_configured");
  });

  it("a good night writes the state file and health says ok", () => {
    const host = liveHost();
    const result = host.run();
    expect(result.status, result.stdout + result.stderr).toBe(0);

    const status = health(host.stateFile);
    expect(status.warnings).toEqual([]);
    expect(status).toMatchObject({
      status: "ok",
      backupDir: host.backupDir,
      lastRun: { ok: true, failure: null },
      offsite: { status: "ok" },
    });
    expect(status.databaseDump?.name).toMatch(/^nightly-\d{8}-\d{6}\.sql\.gz$/);
    expect(status.databaseDump?.sizeBytes).toBeGreaterThan(0);
    expect(status.filesArchive?.name).toMatch(/^files-/);
    expect(status.secretsKeyArchive?.name).toMatch(/^secrets-/);
  });

  it("a failed step writes the state file and health warns with the failed step", () => {
    const host = liveHost();
    const result = host.run({ STUB_DB_DOWN: "1" });
    expect(result.status).toBe(1);

    const status = health(host.stateFile);
    expect(status.status).toBe("warning");
    expect(status.lastRun).toMatchObject({ ok: false, failure: "failed: database dump" });
    expect(status.warnings.map((warning) => warning.code)).toEqual([
      "live_backup_last_run_failed",
      "live_backup_dump_missing",
    ]);
  });

  it("a night that does not run leaves the last backup to go stale: health warns after 30 hours", () => {
    const host = liveHost();
    expect(host.run().status).toBe(0);

    const status = health(host.stateFile, new Date(Date.now() + (MAX_AGE_HOURS + 1) * 3_600_000));
    expect(status.status).toBe("warning");
    expect(status.lastRun?.ok).toBe(true);
    expect(status.warnings.map((warning) => warning.code)).toEqual([
      "live_backup_dump_stale",
      "live_backup_files_stale",
      "live_backup_secrets_key_stale",
    ]);
  });
});
