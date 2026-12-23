#!/usr/bin/env node
// Turn the weekly Metric budgets run into one GS Agentic Manager task (GRE-9023).
//
// `.github/workflows/metric-budgets.yml` runs on a Monday cron. GitHub cannot reach
// the local instance, so the weekly tracked-numbers routine runs this script after
// the cron run. It reads the latest scheduled run on main and:
//   - failed (any conclusion but success): comments on the one open breach task, or
//     creates it when none is open. A run already named on the task is not added again,
//     so a failure every week keeps one task, not one per run.
//   - passed: notes the pass on the open breach task, if any. The owner closes it.
//   - no run yet, or still running: prints that and changes nothing.
//   - newest run started more than 3 days ago: prints STALE and changes nothing, so a
//     late or skipped cron does not read last week's result as this week's (GRE-9675).
//
// Usage:
//   node scripts/metric-budgets-breach-task.mjs [--assignee <agent name or id>] [--dry-run]
//
// Needs `gh` signed in to the repo, plus GSAM_API_URL, GSAM_API_KEY and GSAM_COMPANY_ID
// (GSAM_RUN_ID when present). --dry-run prints what it would send and sends nothing.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PROJECT, UsageError, buildIssuePayload, resolveByNameOrId } from "./gsam-create-review-issue.mjs";

export const WORKFLOW = "metric-budgets.yml";
export const TASK_TITLE = "Metric budgets weekly run failed: UI speed or skill-prep budget broken";
// No Performance Engineer agent exists yet, so Everest routes the fix to W3/W4.
export const DEFAULT_ASSIGNEE = "Everest";
const CLOSED = new Set(["done", "cancelled"]);
const MAX_FAIL_LINES = 30;
// The cron is weekly (Sunday evening); the routine reads it on Monday morning.
export const STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

const USAGE = `Usage: node scripts/metric-budgets-breach-task.mjs [--assignee <agent name or id>] (default ${DEFAULT_ASSIGNEE}) [--dry-run]`;

export function parseArgs(argv) {
  const opts = { assignee: DEFAULT_ASSIGNEE, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--assignee") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new UsageError("--assignee needs a value");
      opts.assignee = value;
      i += 1;
    } else throw new UsageError(`Unknown argument: ${arg}`);
  }
  return opts;
}

function defaultGh(args) {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

export function latestScheduledRun(gh) {
  const runs = JSON.parse(
    gh([
      "run", "list", "--workflow", WORKFLOW, "--event", "schedule", "--branch", "main", "--limit", "1",
      "--json", "databaseId,status,conclusion,url,createdAt,headSha",
    ]),
  );
  return runs[0] ?? null;
}

/** Failed step names, and the checker's FAIL lines from the failed steps' log. */
export function failureDetail(gh, runId) {
  const view = JSON.parse(gh(["run", "view", String(runId), "--json", "jobs"]));
  const failedSteps = [];
  for (const job of view.jobs ?? []) {
    for (const step of job.steps ?? []) {
      if (step.conclusion && !["success", "skipped"].includes(step.conclusion)) {
        failedSteps.push(`${job.name}: ${step.name} (${step.conclusion})`);
      }
    }
  }
  let failLines = [];
  try {
    failLines = gh(["run", "view", String(runId), "--log-failed"])
      .split("\n")
      .filter((line) => /\b(FAIL|FAILED|STALE|Error)\b|omitted budgets? /.test(line))
      .map((line) => line.replace(/^.*?\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, "").trimEnd())
      .slice(0, MAX_FAIL_LINES);
  } catch {
    // The log can be gone or too large; the step names and the run link are enough to start.
  }
  return { failedSteps, failLines };
}

export function failureBody(run, detail) {
  const lines = [
    `Weekly Metric budgets run **${run.conclusion}**: [run ${run.databaseId}](${run.url}) (${run.createdAt}, commit \`${String(run.headSha).slice(0, 10)}\`).`,
    "",
  ];
  if (detail.failedSteps.length) lines.push("Failed steps:", ...detail.failedSteps.map((s) => `- ${s}`), "");
  if (detail.failLines.length) lines.push("Checker output:", "```", ...detail.failLines, "```", "");
  lines.push(
    "Reproduce: `pnpm build && pnpm perf:issue-detail && pnpm perf:task-chat && pnpm bench:skill-prep && pnpm metrics:budgets --group ci`",
    "(see `tests/metrics-budgets/README.md`). The artifact `metric-budgets` on the run has the reports.",
  );
  return lines.join("\n");
}

function taskDescription(body) {
  return [
    "The weekly `ui-budgets` job in `.github/workflows/metric-budgets.yml` failed. It is the only check of the S2 budget, the task-chat load budget and the skill-prep budget (GRE-9023).",
    "",
    "Owner: route to the Performance Engineer (W3/W4). Summit measures and does not tune the numbers.",
    "Each later failing week is added to this task as a comment, not as a new task. Close it when a weekly run passes.",
    "",
    body,
  ].join("\n");
}

function apiBase(env) {
  return String(env.GSAM_API_URL ?? "").replace(/\/+$/, "").replace(/\/api$/, "");
}

function makeApi(env, fetchImpl) {
  const base = apiBase(env);
  const headers = { Authorization: `Bearer ${env.GSAM_API_KEY}`, "Content-Type": "application/json" };
  if (env.GSAM_RUN_ID) headers["X-Paperclip-Run-Id"] = env.GSAM_RUN_ID;
  const call = async (method, p, body) => {
    const res = await fetchImpl(`${base}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) throw new Error(`${method} ${p} failed: ${res.status} ${await res.text()}`);
    return res.json();
  };
  return { get: (p) => call("GET", p), post: (p, body) => call("POST", p, body) };
}

const list = (data, key) => (Array.isArray(data) ? data : data[key] ?? data.items ?? []);

async function findOpenTask(api, company) {
  const rows = list(await api.get(`/api/companies/${company}/issues?q=${encodeURIComponent(TASK_TITLE)}&limit=50`), "issues");
  return rows.find((i) => i.title === TASK_TITLE && !CLOSED.has(i.status)) ?? null;
}

/** The task names a run in its description (the run that opened it) or in a comment. */
async function alreadyNamed(api, issue, runId) {
  const comments = list(await api.get(`/api/issues/${issue.id}/comments`), "comments");
  return [issue.description, ...comments.map((c) => c.body)].some((text) => String(text ?? "").includes(`run ${runId}]`));
}

/** Returns { action, ... }. `log` receives the output lines. */
export async function run(argv, { env = process.env, fetchImpl = fetch, gh = defaultGh, log = console.log, now = Date.now() } = {}) {
  const opts = parseArgs(argv);
  if (opts.help) {
    log(USAGE);
    return { action: "help" };
  }
  const missing = ["GSAM_API_URL", "GSAM_API_KEY", "GSAM_COMPANY_ID"].filter((n) => !env[n]);
  if (missing.length) throw new UsageError(`Missing environment: ${missing.join(", ")} (run this inside a GSAM run)`);

  const latest = latestScheduledRun(gh);
  if (!latest) {
    log(`No scheduled ${WORKFLOW} run on main yet. Nothing to do.`);
    return { action: "none" };
  }
  const ageMs = now - Date.parse(latest.createdAt);
  if (!(ageMs <= STALE_AFTER_MS)) {
    const days = Number.isFinite(ageMs) ? `${(ageMs / 86_400_000).toFixed(1)} days` : "an unknown time";
    log(`STALE: newest scheduled run ${latest.databaseId} started ${days} ago (${latest.createdAt}): ${latest.url}. This week's run is missing or late; no result is read.`);
    return { action: "stale", run: latest };
  }
  if (latest.status !== "completed") {
    log(`Latest scheduled run ${latest.databaseId} is ${latest.status}: ${latest.url}. Check again when it ends.`);
    return { action: "pending", run: latest };
  }

  const api = makeApi(env, fetchImpl);
  const company = encodeURIComponent(env.GSAM_COMPANY_ID);
  const open = await findOpenTask(api, company);
  const prefix = opts.dryRun ? "[dry run] would " : "";

  if (latest.conclusion === "success") {
    log(`PASS: run ${latest.databaseId} ${latest.url}`);
    if (!open || (await alreadyNamed(api, open, latest.databaseId))) return { action: "pass", run: latest };
    const body = `Weekly Metric budgets run passed: [run ${latest.databaseId}](${latest.url}). Close this task once the fix is confirmed.`;
    log(`${prefix}comment on ${open.identifier}: pass`);
    if (!opts.dryRun) await api.post(`/api/issues/${open.id}/comments`, { body });
    return { action: "pass-noted", run: latest, issue: open.identifier, body };
  }

  const body = failureBody(latest, failureDetail(gh, latest.databaseId));
  log(`FAIL: run ${latest.databaseId} ${latest.conclusion} ${latest.url}`);
  if (open) {
    if (await alreadyNamed(api, open, latest.databaseId)) {
      log(`${open.identifier} already names run ${latest.databaseId}. Nothing to add.`);
      return { action: "already-reported", run: latest, issue: open.identifier };
    }
    log(`${prefix}comment on open task ${open.identifier}`);
    if (opts.dryRun) log(body);
    else await api.post(`/api/issues/${open.id}/comments`, { body });
    return { action: "commented", run: latest, issue: open.identifier, body };
  }

  const agents = list(await api.get(`/api/companies/${company}/agents`), "agents").filter((a) => a.status !== "terminated");
  const assignee = resolveByNameOrId("agent", "--assignee", opts.assignee, agents);
  const projects = list(await api.get(`/api/companies/${company}/projects`), "projects");
  const project = resolveByNameOrId("project", "--project", DEFAULT_PROJECT, projects);
  const payload = buildIssuePayload({
    title: TASK_TITLE,
    description: taskDescription(body),
    assigneeAgentId: assignee.id,
    projectId: project.id,
    priority: "high",
  });
  log(`${prefix}create task "${TASK_TITLE}" for ${assignee.name}`);
  if (opts.dryRun) {
    log(JSON.stringify(payload, null, 2));
    return { action: "created", run: latest, payload };
  }
  const created = await api.post(`/api/companies/${company}/issues`, payload);
  log(created.identifier ?? created.id);
  return { action: "created", run: latest, payload, issue: created.identifier ?? created.id };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  run(process.argv.slice(2)).catch((err) => {
    console.error(`metric-budgets-breach-task: ${err.message}`);
    process.exit(err instanceof UsageError ? 2 : 1);
  });
}
