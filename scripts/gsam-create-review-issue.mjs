#!/usr/bin/env node
// Create a GS Agentic Manager platform issue with Keystone's review stage (GRE-8865).
//
// The body is read from a file, so code spans and quotes never go through the shell.
// The fixed fields are always set: no parent, an isolated workspace, status `todo`,
// and one `review` stage whose participant is agent Keystone.
//
// Usage:
//   node scripts/gsam-create-review-issue.mjs --title "..." --body-file body.md \
//     --assignee Beacon [--project "GS Agentic Manager platform"] [--priority medium] \
//     [--extra-reviewer Mikey] [--dry-run]
//
// Reads GSAM_API_URL, GSAM_API_KEY, GSAM_COMPANY_ID and GSAM_RUN_ID from the run
// environment. Agent and project names are looked up through the API, also with
// --dry-run, so a wrong name fails before anything is sent. --dry-run prints the
// request body and sends nothing.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const KEYSTONE_AGENT_ID = "003c68ec-ee61-4134-b748-01443997f802";
export const DEFAULT_PROJECT = "GS Agentic Manager platform";
const PRIORITIES = ["critical", "high", "medium", "low"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const USAGE = `Usage: node scripts/gsam-create-review-issue.mjs --title <text> --body-file <path> --assignee <agent name or id>
  [--project <name or id>] (default "${DEFAULT_PROJECT}")
  [--priority critical|high|medium|low] (default medium)
  [--extra-reviewer <agent name or id>] (repeatable; reviews before Keystone)
  [--dry-run] (print the request body, send nothing)`;

export class UsageError extends Error {}

export function parseArgs(argv) {
  const opts = { extraReviewers: [], dryRun: false, project: DEFAULT_PROJECT, priority: "medium" };
  const takesValue = {
    "--title": "title",
    "--body-file": "bodyFile",
    "--assignee": "assignee",
    "--project": "project",
    "--priority": "priority",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--extra-reviewer" || takesValue[arg]) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${arg} needs a value`);
      i += 1;
      if (arg === "--extra-reviewer") opts.extraReviewers.push(value);
      else opts[takesValue[arg]] = value;
    } else {
      throw new UsageError(`Unknown argument: ${arg}`);
    }
  }
  if (opts.help) return opts;
  for (const [flag, key] of [["--title", "title"], ["--body-file", "bodyFile"], ["--assignee", "assignee"]]) {
    if (!opts[key] || !String(opts[key]).trim()) throw new UsageError(`${flag} is required`);
  }
  if (!PRIORITIES.includes(opts.priority)) {
    throw new UsageError(`--priority must be one of ${PRIORITIES.join(", ")}`);
  }
  return opts;
}

/** Match by id, or by name (case-insensitive). Throws a clear message when nothing or more than one matches. */
export function resolveByNameOrId(kind, flag, value, rows) {
  const wanted = String(value).trim();
  if (UUID.test(wanted)) {
    const row = rows.find((r) => r.id.toLowerCase() === wanted.toLowerCase());
    if (!row) throw new UsageError(`${flag}: no ${kind} with id ${wanted} in this company`);
    return row;
  }
  const matches = rows.filter((r) => String(r.name).trim().toLowerCase() === wanted.toLowerCase());
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new UsageError(`${flag}: ${matches.length} ${kind}s are named "${wanted}"; pass the id instead`);
  }
  const names = rows.map((r) => r.name).sort((a, b) => a.localeCompare(b)).join(", ");
  throw new UsageError(`${flag}: no ${kind} named "${wanted}". Known ${kind}s: ${names}`);
}

function reviewStage(agentId) {
  return { type: "review", approvalsNeeded: 1, participants: [{ type: "agent", agentId }] };
}

/**
 * Build the POST body. Extra reviewers each get their own `review` stage before Keystone's,
 * because a stage passes on one approval: sharing Keystone's stage would let them merge-approve alone.
 */
export function buildIssuePayload({ title, description, assigneeAgentId, projectId, priority, extraReviewerIds = [] }) {
  const stages = [...extraReviewerIds.filter((id) => id !== KEYSTONE_AGENT_ID).map(reviewStage), reviewStage(KEYSTONE_AGENT_ID)];
  return {
    title,
    description,
    status: "todo",
    priority,
    assigneeAgentId,
    projectId,
    parentId: null,
    executionWorkspacePreference: "isolated_workspace",
    executionPolicy: { mode: "normal", commentRequired: true, stages },
  };
}

function apiBase(env) {
  return String(env.GSAM_API_URL ?? "").replace(/\/+$/, "").replace(/\/api$/, "");
}

function requireEnv(env, names) {
  const missing = names.filter((n) => !env[n]);
  if (missing.length) throw new UsageError(`Missing environment: ${missing.join(", ")} (run this inside a GSAM run)`);
}

async function getJson(fetchImpl, url, env) {
  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${env.GSAM_API_KEY}` } });
  if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  return Array.isArray(data) ? data : data.items ?? data.agents ?? data.projects ?? [];
}

/** Returns { payload, identifier? }. `log` receives the output lines. */
export async function run(argv, { env = process.env, fetchImpl = fetch, readFile = readFileSync, log = console.log } = {}) {
  const opts = parseArgs(argv);
  if (opts.help) {
    log(USAGE);
    return {};
  }
  requireEnv(env, ["GSAM_API_URL", "GSAM_API_KEY", "GSAM_COMPANY_ID"]);
  // Read as UTF-8 and keep every byte: no trim, no shell, so backticks and quotes survive.
  const description = readFile(opts.bodyFile, "utf8");
  if (!description.trim()) throw new UsageError(`--body-file ${opts.bodyFile} is empty`);

  const base = apiBase(env);
  const company = encodeURIComponent(env.GSAM_COMPANY_ID);
  const agents = (await getJson(fetchImpl, `${base}/api/companies/${company}/agents`, env)).filter(
    (a) => a.status !== "terminated",
  );
  if (!agents.some((a) => a.id === KEYSTONE_AGENT_ID)) {
    throw new UsageError(`Keystone (${KEYSTONE_AGENT_ID}) is not an agent in this company; not sending`);
  }
  const assignee = resolveByNameOrId("agent", "--assignee", opts.assignee, agents);
  const extraReviewerIds = opts.extraReviewers.map((r) => resolveByNameOrId("agent", "--extra-reviewer", r, agents).id);
  const projects = await getJson(fetchImpl, `${base}/api/companies/${company}/projects`, env);
  const project = resolveByNameOrId("project", "--project", opts.project, projects);

  const payload = buildIssuePayload({
    title: opts.title,
    description,
    assigneeAgentId: assignee.id,
    projectId: project.id,
    priority: opts.priority,
    extraReviewerIds,
  });

  if (opts.dryRun) {
    log(JSON.stringify(payload, null, 2));
    return { payload };
  }

  const headers = { Authorization: `Bearer ${env.GSAM_API_KEY}`, "Content-Type": "application/json" };
  if (env.GSAM_RUN_ID) headers["X-Paperclip-Run-Id"] = env.GSAM_RUN_ID;
  const res = await fetchImpl(`${base}/api/companies/${company}/issues`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Create issue failed: ${res.status} ${await res.text()}`);
  const created = await res.json();
  const identifier = created.identifier ?? created.id;
  log(identifier);
  return { payload, identifier };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  run(process.argv.slice(2)).catch((err) => {
    console.error(`gsam-create-review-issue: ${err.message}`);
    if (err instanceof UsageError) console.error("Run with --help for usage. Nothing was sent.");
    process.exit(err instanceof UsageError ? 2 : 1);
  });
}
