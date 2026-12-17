import type { IssuePriority, IssueStatus } from "../constants.js";

/** The few task fields the Desk, sidebar and palette need to list a task. */
export interface IssueFollowTaskSummary {
  id: string;
  identifier: string | null;
  title: string;
  status: IssueStatus;
  priority: IssuePriority;
  originKind: string;
  updatedAt: Date;
}

/** Counts across a followed task and everything under it. */
export interface IssueFollowRollupCounts {
  total: number;
  done: number;
  inProgress: number;
  /** Open tasks assigned to the viewer, or with a question waiting on a person. */
  waitingOnYou: number;
  blocked: number;
}

export interface IssueFollowRollupUpdate {
  kind: "comment" | "status";
  issueId: string;
  issueIdentifier: string | null;
  issueTitle: string;
  /** Comment excerpt, or the new status for a status change. */
  summary: string;
  at: Date;
}

export interface IssueFollowWithRollup {
  issueId: string;
  followedAt: Date;
  issue: IssueFollowTaskSummary;
  counts: IssueFollowRollupCounts;
  latestUpdates: IssueFollowRollupUpdate[];
}

export interface IssueFollowState {
  issueId: string;
  following: boolean;
}

export interface RecentlyOpenedIssue {
  issueId: string;
  viewedAt: Date;
  issue: IssueFollowTaskSummary;
}

/**
 * What it takes to move a task on, in one line, for the project Focus view.
 * `answer`: a question in the chat waits on a person. `review`: the work is
 * submitted and waits for its check. `blocked`: another task must finish
 * first. `your_move`: assigned to the viewer. `person`: with a teammate.
 * `agent_working`: an agent has it in hand. `queued`: an agent will pick it
 * up. `unassigned`: no one owns it yet. `done`: finished.
 */
export type ProjectFocusNextStepKind =
  | "answer"
  | "review"
  | "blocked"
  | "your_move"
  | "person"
  | "agent_working"
  | "queued"
  | "unassigned"
  | "done";

export interface ProjectFocusNextStep {
  kind: ProjectFocusNextStepKind;
  /** Plain words, e.g. "Waiting on GRE-12: Approve the logo". */
  text: string;
  /** True when the step is the viewer's to take. */
  onYou: boolean;
}

export interface ProjectFocusLastMessage {
  /** "You", an agent's name or a teammate's name. */
  author: string;
  excerpt: string;
  at: Date;
}

export interface ProjectFocusItem {
  issue: IssueFollowTaskSummary;
  /** When the viewer last opened, wrote in or created it; null for items only listed as needing them. */
  lastTouchedAt: Date | null;
  pinned: boolean;
  nextStep: ProjectFocusNextStep;
  lastMessage: ProjectFocusLastMessage | null;
}

/**
 * The project Focus view: the viewer's own way back into the project's work.
 * Recent is the chats they opened, wrote in or started here, newest first.
 */
export interface ProjectFocus {
  projectId: string;
  recent: ProjectFocusItem[];
  pinned: ProjectFocusItem[];
  needsYou: ProjectFocusItem[];
}
