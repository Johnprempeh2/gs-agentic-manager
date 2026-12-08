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
  /** Only release agents push tags. Server release tooling uses host git, not this path. */
  allowTagPush: boolean;
};

/** The client prototype repo for GRE-6516: branches only, John merges (GRE-6577). */
export const CLIENT_PROTOTYPE_REPO = "Johnprempeh2/greatstone-indago-platform";

/** The client survey back end for GRE-7883: branches only, John merges (GRE-7909). */
export const CLIENT_SURVEY_REPO = "Johnprempeh2/indago-portal";

export const DEFAULT_AGENT_GITHUB_REPOSITORIES: readonly string[] = [
  "Johnprempeh2/gs-agentic-manager",
  WEBSITE_REPO,
  CLIENT_PROTOTYPE_REPO,
  CLIENT_SURVEY_REPO,
];

export const DEFAULT_BRANCH_ONLY_AGENT_GITHUB_REPOSITORIES: readonly string[] = [
  CLIENT_PROTOTYPE_REPO,
  CLIENT_SURVEY_REPO,
];

/** Keystone reviews, merges and releases; it alone may push tags from a run. */
export const DEFAULT_TAG_PUSH_AGENT_IDS: readonly string[] = [
  "003c68ec-ee61-4134-b748-01443997f802",
];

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

export function agentGitHubPolicy(agentId: string, env: NodeJS.ProcessEnv = process.env): AgentGitHubPolicy {
  const repositories = normalizeRepositories(
    listFromEnv(env.GSAM_GITHUB_AGENT_REPOSITORIES) ?? DEFAULT_AGENT_GITHUB_REPOSITORIES,
  );
  // An override of the repository list cannot lift the branch-only limit.
  const branchOnlyRepositories = normalizeRepositories(DEFAULT_BRANCH_ONLY_AGENT_GITHUB_REPOSITORIES)
    .filter((repository) => repositories.includes(repository));
  const tagAgents = listFromEnv(env.GSAM_GITHUB_TAG_PUSH_AGENT_IDS) ?? DEFAULT_TAG_PUSH_AGENT_IDS;
  return { repositories, branchOnlyRepositories, allowTagPush: tagAgents.includes(agentId) };
}
