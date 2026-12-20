import { and, eq, ilike, or } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { heartbeatRuns, issueWorkProducts } from "@greatstone/db";
import { WEBSITE_REPO } from "./website/deploy-changes.js";

/**
 * What an agent run may do with the managed GitHub credential (GRE-6168).
 * The GitHub App user token reaches every repository John owns, so GSAM
 * narrows it here: the git credential helper answers only for these
 * repositories, and the launcher refuses repository creation, forks, gists,
 * releases, visibility changes and pushes anywhere else.
 */
export type AgentGitHubPolicy = {
  /** Lower-case `owner/name` repositories the run may authenticate to. */
  repositories: string[];
  /**
   * Of `repositories`, those agents may push branches to and nothing else: no
   * push to main or master, no force-push, no branch delete, no merge.
   */
  branchOnlyRepositories: string[];
  /** Of `branchOnlyRepositories`, those this agent may still `gh pr merge` on. */
  mergeRepositories: string[];
  /** Single pull requests (`owner/name#123`) on branch-only repositories this agent may merge. */
  mergePullRequests: string[];
  /** Only release agents push tags. Server release tooling uses host git, not this path. */
  allowTagPush: boolean;
};

/** The client prototype repo for GRE-6516: branches only, John merges (GRE-6577). */
export const CLIENT_PROTOTYPE_REPO = "Johnprempeh2/greatstone-indago-platform";

/**
 * The client survey back end for GRE-7883: branches only (GRE-7909). Keystone
 * merges its pull requests, and Flint merges Keystone's own (GRE-7990).
 */
export const CLIENT_SURVEY_REPO = "Johnprempeh2/indago-portal";

export const PLATFORM_REPO = "Johnprempeh2/gs-agentic-manager";

export const KEYSTONE_AGENT_ID = "003c68ec-ee61-4134-b748-01443997f802";
export const FLINT_AGENT_ID = "b2761071-0cf7-4e2c-b0e1-7ce40dd595c9";
export const LINTEL_AGENT_ID = "08be6edb-621e-44b8-8109-f80da78bf547";

/** Branch-only repositories where Flint merges only the pull requests Keystone's runs recorded. */
export const AGENT_MERGE_REPOSITORIES: readonly string[] = [CLIENT_SURVEY_REPO];

/**
 * Branch-only repositories each agent may still `gh pr merge` on, whoever
 * opened the pull request (GRE-6580). Keystone merges everyone's. Flint merges
 * Keystone's own platform and website pull requests, which runs seldom record
 * as work products. Lintel merges its own website pull requests (John, 7 and
 * 11 Nov).
 */
const AGENT_MERGE_REPOSITORIES_BY_AGENT = new Map<string, readonly string[]>([
  [KEYSTONE_AGENT_ID, [PLATFORM_REPO, WEBSITE_REPO, CLIENT_SURVEY_REPO]],
  [FLINT_AGENT_ID, [PLATFORM_REPO, WEBSITE_REPO]],
  [LINTEL_AGENT_ID, [WEBSITE_REPO]],
]);

export const DEFAULT_AGENT_GITHUB_REPOSITORIES: readonly string[] = [
  PLATFORM_REPO,
  WEBSITE_REPO,
  CLIENT_PROTOTYPE_REPO,
  CLIENT_SURVEY_REPO,
];

/**
 * GRE-6580: the platform and website too. The pre-push hook can be skipped
 * with `--no-verify`; the launcher cannot.
 */
export const DEFAULT_BRANCH_ONLY_AGENT_GITHUB_REPOSITORIES: readonly string[] = [
  PLATFORM_REPO,
  WEBSITE_REPO,
  CLIENT_PROTOTYPE_REPO,
  CLIENT_SURVEY_REPO,
];

/** Keystone reviews, merges and releases; it alone may push tags from a run. */
export const DEFAULT_TAG_PUSH_AGENT_IDS: readonly string[] = [KEYSTONE_AGENT_ID];

function listFromEnv(value: string | undefined): string[] | null {
  if (value === undefined) return null;
  return value.split(/[\s,]+/).map((entry) => entry.trim()).filter(Boolean);
}

const REPOSITORY_RE = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;

function normalizeRepositories(list: readonly string[]): string[] {
  const repositories = list
    .map((repository) => repository.toLowerCase().replace(/\.git$/, ""))
    .filter((repository) => REPOSITORY_RE.test(repository));
  return [...new Set(repositories)];
}

const PULL_REQUEST_URL_RE = /^https:\/\/github\.com\/([a-z0-9_.-]+\/[a-z0-9_.-]+)\/pull\/(\d+)(?:[\/?#].*)?$/i;

/**
 * `keystonePullRequests`: pull request URLs Keystone's runs recorded as work
 * products. Every agent pushes as the same GitHub user, so GitHub's author
 * cannot tell Keystone apart; the run that recorded the link can.
 */
export function agentGitHubPolicy(
  agentId: string,
  env: NodeJS.ProcessEnv = process.env,
  options: { keystonePullRequests?: readonly string[] } = {},
): AgentGitHubPolicy {
  const repositories = normalizeRepositories(
    listFromEnv(env.GSAM_GITHUB_AGENT_REPOSITORIES) ?? DEFAULT_AGENT_GITHUB_REPOSITORIES,
  );
  // An override of the repository list cannot lift the branch-only limit.
  const branchOnlyRepositories = normalizeRepositories(DEFAULT_BRANCH_ONLY_AGENT_GITHUB_REPOSITORIES)
    .filter((repository) => repositories.includes(repository));
  const branchOnly = (list: readonly string[]) => normalizeRepositories(list)
    .filter((repository) => branchOnlyRepositories.includes(repository));
  const mergeRepositories = branchOnly(AGENT_MERGE_REPOSITORIES_BY_AGENT.get(agentId) ?? []);
  const keystoneMergeable = branchOnly(AGENT_MERGE_REPOSITORIES);
  const mergePullRequests = agentId !== FLINT_AGENT_ID ? [] : [...new Set(
    (options.keystonePullRequests ?? []).flatMap((url) => {
      const match = PULL_REQUEST_URL_RE.exec(url.trim());
      const repository = match?.[1].toLowerCase();
      return repository && keystoneMergeable.includes(repository) ? [`${repository}#${Number(match![2])}`] : [];
    }),
  )];
  const tagAgents = listFromEnv(env.GSAM_GITHUB_TAG_PUSH_AGENT_IDS) ?? DEFAULT_TAG_PUSH_AGENT_IDS;
  return {
    repositories,
    branchOnlyRepositories,
    mergeRepositories,
    mergePullRequests,
    allowTagPush: tagAgents.includes(agentId),
  };
}

/** Pull request work products recorded by Keystone's runs on the merge repositories. */
export async function keystonePullRequestUrls(db: Db, companyId: string): Promise<string[]> {
  const rows = await db
    .select({ url: issueWorkProducts.url })
    .from(issueWorkProducts)
    .innerJoin(heartbeatRuns, eq(issueWorkProducts.createdByRunId, heartbeatRuns.id))
    .where(and(
      eq(issueWorkProducts.companyId, companyId),
      eq(issueWorkProducts.type, "pull_request"),
      eq(heartbeatRuns.companyId, companyId),
      eq(heartbeatRuns.agentId, KEYSTONE_AGENT_ID),
      or(...AGENT_MERGE_REPOSITORIES.map((repository) =>
        ilike(issueWorkProducts.url, `https://github.com/${repository}/pull/%`))),
    ));
  return rows.flatMap((row) => (row.url ? [row.url] : []));
}
