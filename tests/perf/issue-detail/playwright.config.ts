import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";
import { scrubParentInstanceEnv } from "../../fixtures/sandbox-env";

const PORT = Number(process.env.GSAM_ISSUE_PERF_PORT ?? 3201);
const EXTERNAL_URL = process.env.GSAM_ISSUE_PERF_BASE_URL;
if (EXTERNAL_URL) {
  const target = new URL(EXTERNAL_URL);
  if (
    !["http:", "https:"].includes(target.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) ||
    target.username || target.password || target.search || target.hash || target.pathname !== "/"
  ) {
    throw new Error("GSAM_ISSUE_PERF_BASE_URL must be a loopback origin for a disposable local instance; these tests create fixtures.");
  }
}
const BASE_URL = EXTERNAL_URL ?? `http://127.0.0.1:${PORT}`;
// GSAM_ISSUE_PERF_HOME pins the sandbox data dir (`pnpm test:metrics:s2` uses ./tmp/s2-check-*).
const GSAM_HOME = process.env.GSAM_ISSUE_PERF_HOME
  ? path.resolve(process.env.GSAM_ISSUE_PERF_HOME)
  : fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-issue-perf-home-"));
fs.mkdirSync(GSAM_HOME, { recursive: true });
const GSAM_INSTANCE_ID = "playwright-issue-perf";
const GSAM_CONFIG = path.join(GSAM_HOME, "instances", GSAM_INSTANCE_ID, "config.json");

scrubParentInstanceEnv(["GSAM_ISSUE_PERF_", "GSAM_UI_DEV_MIDDLEWARE"]);
process.env.GSAM_HOME = GSAM_HOME;
process.env.GSAM_CONFIG = GSAM_CONFIG;

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  timeout: 30 * 60_000,
  workers: 1,
  fullyParallel: false,
  use: {
    baseURL: BASE_URL,
    browserName: "chromium",
    headless: true,
  },
  webServer: EXTERNAL_URL ? undefined : {
    command: "pnpm gsam onboard --yes --run",
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    // Playwright otherwise SIGKILLs the server, so embedded Postgres never removes
    // /tmp/.s.PGSQL.<port>; after about 20 runs the port lookahead is used up (GRE-8199).
    // SIGTERM lets the server stop Postgres cleanly.
    gracefulShutdown: { signal: "SIGTERM", timeout: 30_000 },
    stdout: "pipe",
    stderr: "pipe",
    env: {
      NODE_ENV: "development",
      // Time the built bundle users load (ui/dist, from `pnpm build`), not Vite's unbundled dev modules.
      GSAM_UI_DEV_MIDDLEWARE: process.env.GSAM_UI_DEV_MIDDLEWARE ?? "false",
      PORT: String(PORT),
      GSAM_OPEN_ON_LISTEN: "false",
      GSAM_HOME,
      GSAM_INSTANCE_ID,
      GSAM_CONFIG,
      GSAM_AGENT_JWT_SECRET: "playwright-issue-perf-agent-jwt-secret",
      GSAM_TOOL_ACTION_SIGNING_SECRET: "playwright-issue-perf-tool-action-signing-secret",
      GSAM_BIND: "loopback",
      GSAM_DEPLOYMENT_MODE: "local_trusted",
      GSAM_DEPLOYMENT_EXPOSURE: "private",
    },
  },
  outputDir: process.env.GSAM_ISSUE_PERF_OUTPUT_DIR
    ? path.resolve(process.env.GSAM_ISSUE_PERF_OUTPUT_DIR, "playwright")
    : "../../../test-results/issue-detail-perf/playwright",
  reporter: [["list"]],
});
