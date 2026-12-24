import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  buildAgentMentionHref,
  isRoutineIssueOriginKind,
  type Agent,
  type Issue,
  type IssueFollowWithRollup,
  type IssueStatus,
  type RecentlyOpenedIssue,
} from "@greatstone/shared";
import { Check, CheckCircle2, ChevronRight, CircleDot, ClipboardList, Network, RotateCcw } from "lucide-react";
import { Link, useActiveCompanyPrefix, useLocation, useNavigate } from "@/lib/router";
import { applyCompanyPrefix } from "@/lib/company-routes";
import { useCopyAction } from "@/lib/use-copy-action";
import { Button } from "@/components/ui/button";
import { IconTip } from "@/components/ui/tooltip";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { DropdownMenuCheckboxItem } from "@/components/ui/dropdown-menu";
import { myTasksListText } from "../lib/my-tasks-text";
import { issuesApi } from "../api/issues";
import { agentsApi } from "../api/agents";
import { projectsApi } from "../api/projects";
import { authApi } from "../api/auth";
import { accessApi } from "../api/access";
import { canOverrideReviews } from "../components/issue-properties/ReviewOverrideActions";
import { MemberDeskView } from "../components/desk/MemberDeskView";
import { WaitingOutsideButton } from "../components/decisions-feed/WaitingOutsideButton";
import { DecisionFeedCard, decisionCardTaskId } from "../components/decisions-feed/DecisionFeedCard";
import { NeedsMeList } from "../components/NeedsMeList";
import { decisionsCountOf, useDecisionsFeed, useNeedsMe } from "../hooks/useDecisionsFeed";
import { AtDeskGroup, splitAtDeskCards } from "../components/decisions-feed/AtDeskGroup";
import { useCompany } from "../context/CompanyContext";
import { useTaskRunStates } from "../hooks/useTaskRunStates";
import { runStateForTask } from "../lib/task-run-state";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { queryKeys } from "../lib/queryKeys";
import { createIssueDetailLocationState } from "../lib/issueDetailBreadcrumb";
import {
  MY_TASKS_GROUPS,
  MY_TASKS_GROUP_LABELS,
  MY_TASKS_OPEN_STATUSES,
  MY_TASKS_REASON_LABELS,
  askTargetAgentId,
  handOffAgentChoices,
  isGoneQuiet,
  lastWorkAt,
  mergeMyTasks,
  myTasksAskState,
  myTasksGroupOf,
  selectDoneToday,
  selectHandedOffTasks,
} from "../lib/myTasks";
import { IssuesList, type IssuesCustomGrouping } from "../components/IssuesList";
import { EntityRow } from "../components/EntityRow";
import { EmptyState } from "../components/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { ISSUES_ROW_PRESENTATION, ISSUES_TOOLBAR_PRESENTATION } from "./Issues";
import { ErrorState } from "../components/ErrorState";
import { useDialogActions } from "../context/DialogContext";
import { useToastActions } from "../context/ToastContext";
import { resolveLeadAgent } from "../components/MobileEverestButton";
import {
  MyTasksAskBox,
  MyTasksAskButton,
  MyTasksAskStateBadge,
  MyTasksDiscussButton,
  MyTasksHandOff,
  MyTasksTickBox,
} from "../components/MyTasksRowControls";
import { MyTasksDiscussPanel, useMyTasksDiscussOverlay } from "../components/MyTasksDiscussPanel";
import { useIsWideScreen } from "../hooks/useIsWideScreen";
import { useIsPhone } from "../hooks/useIsPhone";
import { FollowRollupSummary, FollowTaskToggle } from "../components/FollowTask";
import { StatusIcon } from "../components/StatusIcon";
import { PriorityIcon } from "../components/PriorityIcon";
import { useIssueFollows, useRecentlyOpenedIssuesQuery } from "../hooks/useIssueFollows";
import { SHOW_TASK_PRIORITY_UI } from "../lib/ui-flags";
import { relativeTime } from "../lib/utils";
import { CopyActionLabel } from "@/components/CopyActionLabel";

/** Desk rows carry no decision rows of their own: decisions are cards. */
const NO_DECISION_ISSUES: ReadonlyMap<string, Issue | null> = new Map();
/** Done today and handed-off tasks are read from the most recently active. */
const DONE_TODAY_FETCH_LIMIT = 50;
const HANDED_OFF_FETCH_LIMIT = 200;
/** How long the Undo on a ticked task stays up. */
const UNDO_TOAST_MS = 5000;

const askBoxId = (issueId: string) => `my-tasks-ask-${issueId}`;
const SHOW_ROUTINE_STORAGE_KEY = "paperclip:desk-show-routine";

function readShowRoutine(): boolean {
  try {
    return window.localStorage.getItem(SHOW_ROUTINE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeShowRoutine(value: boolean) {
  try {
    window.localStorage.setItem(SHOW_ROUTINE_STORAGE_KEY, String(value));
  } catch {
    // The toggle still works for this visit without browser storage.
  }
}
const DISCUSS_PANEL_ID = "my-tasks-discuss-panel";

/** The visible copy of a row control: phone and laptop layouts each render one. */
function visibleElement(selector: string): HTMLElement | null {
  const matches = [...document.querySelectorAll<HTMLElement>(selector)];
  return matches.find((element) => element.getClientRects().length > 0) ?? matches[0] ?? null;
}

function focusSoon(selector: string) {
  requestAnimationFrame(() => visibleElement(selector)?.focus());
}

/** Tick boxes after this one, in screen order, so focus can move on after a tick. */
function nextTickTarget(issueId: string): string | null {
  const ticks = [...document.querySelectorAll<HTMLElement>("[data-my-tasks-tick]")].filter(
    (element) => element.getClientRects().length > 0 || element.dataset.myTasksTick === issueId,
  );
  const index = ticks.findIndex((element) => element.dataset.myTasksTick === issueId);
  if (index < 0) return null;
  const next = ticks.slice(index + 1).find((element) => element.dataset.myTasksTick !== issueId)
    ?? ticks.slice(0, index).reverse().find((element) => element.dataset.myTasksTick !== issueId);
  return next?.dataset.myTasksTick ?? null;
}

/**
 * Desk (was My tasks): the tasks you pinned with how far they have got, what
 * needs you, and the tasks you opened lately. A pinned task shows only in
 * Pinned, at the top. Routine chores made by schedules
 * and the system stay out of the way until you ask for them.
 */
export function Desk() {
  const { openNewIssue } = useDialogActions();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const [askOpenId, setAskOpenId] = useState<string | null>(null);
  const [discussId, setDiscussId] = useState<string | null>(null);
  const discussOverlay = useMyTasksDiscussOverlay();
  const companyPrefix = useActiveCompanyPrefix();
  const listCopy = useCopyAction();
  const [showRoutine, setShowRoutineState] = useState(readShowRoutine);
  const setShowRoutine = (value: boolean) => {
    setShowRoutineState(value);
    writeShowRoutine(value);
  };
  // Pinned = followed in the API. Open ones only; a finished task leaves the top.
  const {
    follows,
    isLoading: followsLoading,
    error: followsError,
    refetch: refetchFollows,
    isFetching: followsFetching,
  } = useIssueFollows(selectedCompanyId);
  const pinned = useMemo(
    () => follows.filter(({ issue }) => issue.status !== "done" && issue.status !== "cancelled"),
    [follows],
  );
  const pinnedIds = useMemo(() => new Set(pinned.map(({ issueId }) => issueId)), [pinned]);
  const recentQuery = useRecentlyOpenedIssuesQuery(selectedCompanyId);
  const recentlyOpened = useMemo(() => recentQuery.data ?? [], [recentQuery.data]);

  useEffect(() => {
    // Named as in the sidebar.
    setBreadcrumbs([{ label: "Desk" }]);
  }, [setBreadcrumbs]);

  const { data: session } = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
  });
  const currentUserId = session?.user?.id ?? session?.session?.userId ?? null;

  const myTasksKey = useMemo(() => ["issues", selectedCompanyId, "my-tasks"] as const, [selectedCompanyId]);
  const doneTodayKey = useMemo(() => [...myTasksKey, "done-today"] as const, [myTasksKey]);
  const handedOffKey = useMemo(() => [...myTasksKey, "handed-off"] as const, [myTasksKey]);

  // touchedByUserId=me adds the comment times the Ask state is read from.
  const {
    data: issues,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: myTasksKey,
    queryFn: () =>
      issuesApi.list(selectedCompanyId!, {
        assigneeUserId: "me",
        touchedByUserId: "me",
        status: MY_TASKS_OPEN_STATUSES.join(","),
        includeBlocks: true,
        excludeParked: true,
      }),
    enabled: !!selectedCompanyId,
    refetchOnWindowFocus: true,
  });

  const { data: doneIssues } = useQuery({
    queryKey: doneTodayKey,
    queryFn: () =>
      issuesApi.list(selectedCompanyId!, {
        assigneeUserId: "me",
        touchedByUserId: "me",
        status: "done",
        sortField: "updated",
        sortDir: "desc",
        limit: DONE_TODAY_FETCH_LIMIT,
        excludeParked: true,
      }),
    enabled: !!selectedCompanyId,
    refetchOnWindowFocus: true,
  });

  // Tasks handed to an agent leave the list above; this finds them again.
  const { data: touchedIssues } = useQuery({
    queryKey: handedOffKey,
    queryFn: () =>
      issuesApi.list(selectedCompanyId!, {
        touchedByUserId: "me",
        status: MY_TASKS_OPEN_STATUSES.join(","),
        sortField: "updated",
        sortDir: "desc",
        limit: HANDED_OFF_FETCH_LIMIT,
        excludeParked: true,
      }),
    enabled: !!selectedCompanyId,
    refetchOnWindowFocus: true,
  });

  // Decisions live here: the same feed and count as the sidebar badge.
  const {
    data: decisionsFeed,
    isLoading: decisionsLoading,
    error: decisionsError,
    refetch: refetchDecisions,
    isFetching: decisionsFetching,
  } = useDecisionsFeed(selectedCompanyId);
  const { data: needsMe } = useNeedsMe(selectedCompanyId);
  // On a phone each decision opens short, so every one fits before a scroll (GRE-1918).
  const isPhone = useIsPhone();
  const allDecisionCards = useMemo(() => decisionsFeed?.cards ?? [], [decisionsFeed]);
  // "At your desk" cards (GRE-450) sit apart, outside the one count.
  const { phone: decisionCards, desk: deskCards } = useMemo(() => splitAtDeskCards(allDecisionCards), [allDecisionCards]);
  const cardTaskIds = useMemo(
    () => new Set(allDecisionCards.map(decisionCardTaskId).filter((id): id is string => Boolean(id))),
    [allDecisionCards],
  );
  // The Decisions links land on #desk-needs-me: scroll there once it has rendered.
  // Pinned is not part of this: its slot loads and fails on its own. Gating the
  // page on it looped (IssuesList's follows observer refetched the failed
  // query on mount, the page fell back to the skeleton, and so on).
  const deskLoaded = !isLoading && !decisionsLoading;
  useEffect(() => {
    if (deskLoaded && location.hash === "#desk-needs-me") {
      document.getElementById("desk-needs-me")?.scrollIntoView({ block: "start" });
    }
  }, [deskLoaded, location.hash]);

  const { data: boardAccess } = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
  });
  const mayOverrideReviews = selectedCompanyId ? canOverrideReviews(selectedCompanyId, boardAccess) : false;
  // The owner can open any member's Desk ("View Ben That's Desk").
  const isOwner = Boolean(selectedCompanyId && boardAccess && (
    boardAccess.source === "local_implicit"
    || boardAccess.memberships?.some((m) => m.companyId === selectedCompanyId && m.status === "active" && m.membershipRole === "owner")
  ));
  const { data: companyMembers } = useQuery({
    queryKey: queryKeys.access.companyMembers(selectedCompanyId ?? ""),
    queryFn: () => accessApi.listMembers(selectedCompanyId!),
    enabled: !!selectedCompanyId && isOwner,
  });
  const otherMembers = useMemo(
    () => (companyMembers?.members ?? []).filter((m) =>
      m.principalType === "user" && m.status === "active" && m.principalId !== currentUserId),
    [companyMembers, currentUserId],
  );
  const memberParam = new URLSearchParams(location.search).get("member");
  const viewedMember = memberParam ? otherMembers.find((m) => m.principalId === memberParam) ?? null : null;

  const { data: agents } = useQuery({
    queryKey: queryKeys.agents.list(selectedCompanyId!),
    queryFn: () => agentsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId,
  });

  const { data: projects } = useQuery({
    queryKey: queryKeys.projects.list(selectedCompanyId!, { includeArchived: true }),
    queryFn: () => projectsApi.list(selectedCompanyId!, { includeArchived: true }),
    enabled: !!selectedCompanyId,
  });

  // Rows are the tasks assigned to you; what needs a decision is a card above them.
  const merged = useMemo(
    () => mergeMyTasks({ issues: issues ?? [], decisions: [], decisionIssues: NO_DECISION_ISSUES, currentUserId }),
    [issues, currentUserId],
  );

  // Everything the Desk lists, pinned included; the Pinned cards reuse these rows' actions.
  const deskIssueById = useMemo(() => {
    const byId = new Map(merged.issues.map((issue) => [issue.id, issue]));
    for (const issue of selectHandedOffTasks(touchedIssues ?? [], currentUserId)) {
      if (!byId.has(issue.id)) byId.set(issue.id, issue);
    }
    for (const issue of selectDoneToday(doneIssues ?? [])) {
      if (!byId.has(issue.id)) byId.set(issue.id, issue);
    }
    return byId;
  }, [merged.issues, touchedIssues, doneIssues, currentUserId]);
  // Pinned tasks already sit at the top, and a task with a decision card is
  // that card: neither shows again as a row.
  // A task you are blocking sits in Decisions too, so it is not repeated here.
  const blockingIds = useMemo(() => new Set((needsMe?.blockingTasks ?? []).map((task) => task.id)), [needsMe]);
  const listedIssues = useMemo(
    () => [...deskIssueById.values()].filter((issue) =>
      !pinnedIds.has(issue.id) && !cardTaskIds.has(issue.id) && !blockingIds.has(issue.id)),
    [deskIssueById, pinnedIds, cardTaskIds, blockingIds],
  );

  // Routine chores (schedules, digests, self-checks) stay hidden unless asked for.
  const routineCount = useMemo(
    () => listedIssues.filter((issue) => isRoutineIssueOriginKind(issue.originKind)).length,
    [listedIssues],
  );
  const visibleIssues = useMemo(
    () => (showRoutine ? listedIssues : listedIssues.filter((issue) => !isRoutineIssueOriginKind(issue.originKind))),
    [listedIssues, showRoutine],
  );
  // Tidy desk: a week without work moves a task to "Gone quiet" at the bottom.
  const [liveIssues, quietIssues] = useMemo(() => {
    const now = Date.now();
    const live: Issue[] = [];
    const quiet: Issue[] = [];
    for (const issue of visibleIssues) (isGoneQuiet(issue, now) ? quiet : live).push(issue);
    return [live, quiet];
  }, [visibleIssues]);
  const visibleRecent = useMemo(
    () => recentlyOpened.filter(({ issueId, issue }) =>
      !pinnedIds.has(issueId) && (showRoutine || !isRoutineIssueOriginKind(issue.originKind))),
    [recentlyOpened, showRoutine, pinnedIds],
  );

  const leadAgent = useMemo(() => resolveLeadAgent(agents ?? []), [agents]);
  const leadAgentId = leadAgent?.id ?? null;
  const handOffAgents = useMemo(() => handOffAgentChoices(agents ?? [], leadAgentId), [agents, leadAgentId]);
  // Said in Hand to agent when nobody can take the work, instead of a silent grey button.
  const handOffUnavailable = (agents ?? []).some((agent) => agent.status === "paused")
    ? "All agents are paused. Resume one in Agents to hand work over."
    : "No agent can take work yet. Add or resume one in Agents.";
  const agentById = useMemo(() => new Map((agents ?? []).map((agent) => [agent.id, agent])), [agents]);

  // "Assigned" is every row's reason here, so only the telling ones show.
  const issueTagsById = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const [id, reasons] of merged.reasonsById) {
      map.set(id, reasons.filter((reason) => reason !== "assigned").map((reason) => MY_TASKS_REASON_LABELS[reason]));
    }
    return map;
  }, [merged.reasonsById]);

  const groupGrouping = useMemo<IssuesCustomGrouping>(
    () => ({
      label: "Who acts",
      groups: MY_TASKS_GROUPS.map((group) => ({ key: group, label: MY_TASKS_GROUP_LABELS[group] })),
      groupKeyForIssue: (issue) => myTasksGroupOf(issue, merged.reasonsById.get(issue.id) ?? []),
    }),
    [merged.reasonsById],
  );

  const issueLinkState = useMemo(
    () =>
      createIssueDetailLocationState(
        "Desk",
        `${location.pathname}${location.search}${location.hash}`,
        "issues",
      ),
    [location.pathname, location.search, location.hash],
  );

  const refreshMyTasks = useCallback(
    (id: string) => {
      void queryClient.invalidateQueries({ queryKey: myTasksKey });
      void queryClient.invalidateQueries({ queryKey: queryKeys.issues.detail(id) });
    },
    [queryClient, myTasksKey],
  );

  /** Moves a row at once; the refetch after the request brings the server's copy. */
  const patchIssueLocally = useCallback(
    (issue: Issue, patch: Partial<Issue>) => {
      const next = { ...issue, ...patch } as Issue;
      const replace = (list: Issue[] | undefined) => list?.map((item) => (item.id === issue.id ? { ...item, ...patch } : item));
      const closed = next.status === "done" || next.status === "cancelled";
      queryClient.setQueryData<Issue[]>(myTasksKey, (list) => {
        if (!list) return list;
        if (closed) return list.filter((item) => item.id !== issue.id);
        if (next.assigneeUserId !== currentUserId) return list.filter((item) => item.id !== issue.id);
        return list.some((item) => item.id === issue.id) ? replace(list) : [next, ...list];
      });
      queryClient.setQueryData<Issue[]>(doneTodayKey, (list) => {
        if (!list) return list;
        const rest = list.filter((item) => item.id !== issue.id);
        return next.status === "done" ? [next, ...rest] : rest;
      });
      queryClient.setQueryData<Issue[]>(handedOffKey, (list) => {
        if (!list) return list;
        return list.some((item) => item.id === issue.id) ? replace(list) : [next, ...list];
      });
      queryClient.setQueryData<Issue>(queryKeys.issues.detail(issue.id), (current) =>
        current ? { ...current, ...patch } : current,
      );
    },
    [queryClient, myTasksKey, doneTodayKey, handedOffKey, currentUserId],
  );

  const updateIssue = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => issuesApi.update(id, data),
    onSuccess: (_issue, { id }) => refreshMyTasks(id),
    onError: (error) => {
      pushToast({
        title: "Could not update the task",
        body: error instanceof Error ? error.message : "Try again in a moment.",
        tone: "error",
      });
    },
  });

  const setStatus = useMutation({
    mutationFn: ({ issue, status }: { issue: Issue; status: IssueStatus; previous: Issue }) =>
      issuesApi.update(issue.id, { status }),
    onMutate: ({ issue, status }) => {
      patchIssueLocally(issue, { status, completedAt: status === "done" ? new Date() : null });
    },
    onError: (err, { previous }) => {
      patchIssueLocally(previous, previous);
      pushToast({
        title: "Could not update the task",
        body: err instanceof Error ? err.message : undefined,
        tone: "error",
      });
    },
    onSettled: (_data, _err, { issue }) => refreshMyTasks(issue.id),
  });

  // Normal close path: the server unblocks and wakes dependents as on any close.
  const tick = (issue: Issue, done: boolean) => {
    const previousStatus = issue.status;
    if (done) {
      const nextFocus = nextTickTarget(issue.id);
      setStatus.mutate({ issue, status: "done", previous: issue });
      if (nextFocus) focusSoon(`[data-my-tasks-tick="${nextFocus}"]`);
      pushToast({
        id: `my-tasks-done-${issue.id}`,
        title: `Done: ${issue.identifier ?? issue.title}`,
        tone: "success",
        ttlMs: UNDO_TOAST_MS,
        action: {
          label: "Undo",
          onClick: () => {
            const current = { ...issue, status: "done" as const };
            setStatus.mutate({ issue: current, status: previousStatus, previous: current });
            focusSoon(`[data-my-tasks-tick="${issue.id}"]`);
          },
        },
      });
    } else {
      // Unticking later has no record of the old status; the task goes back to Todo.
      setStatus.mutate({ issue, status: "todo", previous: issue });
      focusSoon(`[data-my-tasks-tick="${issue.id}"]`);
    }
  };

  // Tidy desk: a task the hourly check flagged as looking finished.
  // A review waiting on you is one of your decisions; any other review is
  // someone else's, and closing it needs reviews:override (the server checks).
  const reviewByOther = (issue: Issue) =>
    issue.status === "in_review" && !(merged.reasonsById.get(issue.id) ?? []).includes("decision");
  const closeFinished = (issue: Issue) => {
    if (!reviewByOther(issue)) {
      tick(issue, true);
      return;
    }
    updateIssue.mutate({
      id: issue.id,
      data: {
        status: "done",
        reviewOverride: true,
        overrideReason: `Looks finished. ${(issue.looksFinishedReasons ?? []).join(" ")}`.trim(),
      },
    });
  };

  const notFinished = useMutation({
    mutationFn: (issue: Issue) => issuesApi.dismissLooksFinished(issue.id),
    onMutate: (issue) => patchIssueLocally(issue, { looksFinishedAt: null, looksFinishedReasons: null }),
    onError: (err, issue) => {
      patchIssueLocally(issue, issue);
      pushToast({
        title: "Could not update the task",
        body: err instanceof Error ? err.message : undefined,
        tone: "error",
      });
    },
    onSettled: (_data, _err, issue) => refreshMyTasks(issue.id),
  });

  // The server clears the flag when a closed task opens again.
  const reopen = (issue: Issue) => {
    setStatus.mutate({ issue: { ...issue, looksFinishedAt: null }, status: "todo", previous: issue });
  };

  const handOff = useMutation({
    mutationFn: ({ issue, agent, instruction }: { issue: Issue; agent: Agent; instruction: string }) =>
      issuesApi.update(issue.id, {
        assigneeAgentId: agent.id,
        assigneeUserId: null,
        // A backlog task does not wake its assignee; Todo does.
        ...(issue.status === "backlog" ? { status: "todo" } : {}),
        // Always a comment: the agent reads it, and it marks the task as waiting on them.
        comment: instruction || `Handed to ${agent.name} from the Desk.`,
      }),
    onMutate: ({ issue, agent }) => {
      patchIssueLocally(issue, {
        assigneeAgentId: agent.id,
        assigneeUserId: null,
        myLastCommentAt: new Date(),
        ...(issue.status === "backlog" ? { status: "todo" as const } : {}),
      });
    },
    onSuccess: (_issue, { agent }) => {
      pushToast({ title: `Handed to ${agent.name}`, body: `${agent.name} has been woken to start.`, tone: "success" });
    },
    onError: (err, { issue }) => {
      patchIssueLocally(issue, issue);
      pushToast({
        title: "Could not hand off the task",
        body: err instanceof Error ? err.message : undefined,
        tone: "error",
      });
    },
    onSettled: (_data, _err, { issue }) => refreshMyTasks(issue.id),
  });

  // The assignee agent wakes on any comment; anyone else is woken by an @mention.
  const ask = useMutation({
    mutationFn: ({ issue, agent, question }: { issue: Issue; agent: Agent; question: string }) => {
      const body = issue.assigneeAgentId === agent.id
        ? question
        : `[@${agent.name}](${buildAgentMentionHref(agent.id, agent.icon)}) ${question}`;
      return issuesApi.addComment(issue.id, body, undefined, undefined, undefined, crypto.randomUUID());
    },
    onMutate: ({ issue }) => {
      patchIssueLocally(issue, { myLastCommentAt: new Date() });
      setAskOpenId(null);
      focusSoon(`[data-my-tasks-ask="${issue.id}"]`);
    },
    onSuccess: (_comment, { agent }) => {
      pushToast({ title: `Asked ${agent.name}`, body: "The row shows Answer ready when they reply.", tone: "success" });
    },
    onError: (err, { issue, question }) => {
      patchIssueLocally(issue, issue);
      pushToast({
        title: "Could not send the question",
        body: err instanceof Error ? `${err.message} Your question: ${question}` : `Your question: ${question}`,
        tone: "error",
      });
    },
    onSettled: (_data, _err, { issue }) => refreshMyTasks(issue.id),
  });

  const closeAsk = (issueId: string) => {
    setAskOpenId(null);
    focusSoon(`[data-my-tasks-ask="${issueId}"]`);
  };

  // Opening the thread reads it, so an "Answer ready" row settles.
  const markRead = useMutation({
    mutationFn: (issue: Issue) => issuesApi.markRead(issue.id),
    onMutate: (issue) => patchIssueLocally(issue, { myLastReadAt: new Date() }),
    onSettled: (_data, _err, issue) => refreshMyTasks(issue.id),
  });

  // A plain comment: the server wakes the assignee agent as on the task page.
  const reply = useMutation({
    mutationFn: ({ issue, body, clientRequestId }: { issue: Issue; body: string; clientRequestId?: string }) =>
      issuesApi.addComment(issue.id, body, undefined, undefined, undefined, clientRequestId ?? crypto.randomUUID()),
    onMutate: ({ issue }) => {
      patchIssueLocally(issue, { myLastCommentAt: new Date() });
    },
    onError: (err, { issue }) => {
      patchIssueLocally(issue, issue);
      pushToast({
        title: "Could not send the reply",
        body: err instanceof Error ? err.message : undefined,
        tone: "error",
      });
    },
    onSettled: (_data, _err, { issue }) => {
      refreshMyTasks(issue.id);
      void queryClient.invalidateQueries({ queryKey: queryKeys.issues.comments(issue.id) });
    },
  });

  const openDiscuss = (issue: Issue) => {
    setDiscussId(issue.id);
    const answerReady = myTasksAskState(issue) === "answered";
    if (answerReady) markRead.mutate(issue);
  };

  const closeDiscuss = () => {
    const issueId = discussId;
    setDiscussId(null);
    if (issueId) focusSoon(`[data-my-tasks-discuss="${issueId}"]`);
  };

  const askTargetOf = (issue: Issue) => {
    const id = askTargetAgentId(issue, leadAgentId);
    return id ? agentById.get(id) ?? null : null;
  };

  const renderRowLeading = (issue: Issue) => (
    <MyTasksTickBox issue={issue} onCheckedChange={(done) => tick(issue, done)} />
  );

  // The docked panel narrows the list: actions go icon only so titles keep their room.
  const wideScreen = useIsWideScreen();
  // Icons only when the Discuss panel takes the side, or the screen is not wide: the title keeps the room.
  const compactActions = (discussId !== null && !discussOverlay) || !wideScreen;

  const renderDiscuss = (issue: Issue, compact = compactActions) => (
    <MyTasksDiscussButton
      issue={issue}
      open={discussId === issue.id}
      controlsId={DISCUSS_PANEL_ID}
      compact={compact}
      onToggle={() => (discussId === issue.id ? closeDiscuss() : openDiscuss(issue))}
    />
  );

  // `labelled`: the actions sit on their own line (a pinned card), so the most
  // used ones keep their words whatever the screen width.
  const renderRowActions = (issue: Issue, labelled = false) => {
    const compact = labelled ? false : compactActions;
    if (issue.status === "done") {
      if (!issue.looksFinishedAt) return renderDiscuss(issue, compact);
      return (
        <>
          {(() => {
            const button = (
              <Button
                type="button"
                variant="ghost"
                size={compact ? "icon-xs" : "xs"}
                data-desk-reopen={issue.id}
                aria-label={`Reopen ${issue.identifier ?? issue.title}`}
                onClick={() => reopen(issue)}
              >
                <RotateCcw aria-hidden />
                {compact ? null : "Reopen"}
              </Button>
            );
            return <IconTip label="Reopen" off={!compact}>{button}</IconTip>;
          })()}
          {renderDiscuss(issue, compact)}
        </>
      );
    }
    if (issue.looksFinishedAt) {
      const mayClose = !reviewByOther(issue) || mayOverrideReviews;
      return (
        <>
          {mayClose ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-desk-close-finished={issue.id}
              aria-label={`Close ${issue.identifier ?? issue.title}`}
              onClick={() => closeFinished(issue)}
            >
              <Check aria-hidden />
              Close
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-desk-not-finished={issue.id}
            aria-label={`Not finished: ${issue.identifier ?? issue.title}`}
            onClick={() => notFinished.mutate(issue)}
          >
            Not finished
          </Button>
          {renderDiscuss(issue, compact)}
        </>
      );
    }
    const askState = myTasksAskState(issue);
    return (
      <>
        {askState ? <MyTasksAskStateBadge state={askState} /> : null}
        <MyTasksHandOff
          issue={issue}
          agents={handOffAgents}
          leadAgentId={leadAgentId}
          compact={compact}
          unavailableReason={handOffUnavailable}
          onHandOff={(agent, instruction) => handOff.mutate({ issue, agent, instruction })}
        />
        <MyTasksAskButton
          issue={issue}
          expanded={askOpenId === issue.id}
          controlsId={askBoxId(issue.id)}
          compact={compact}
          onToggle={() => (askOpenId === issue.id ? closeAsk(issue.id) : setAskOpenId(issue.id))}
        />
        <WaitingOutsideButton
          companyId={issue.companyId}
          issueId={issue.id}
          issueLabel={issue.identifier}
          compact
        />
        {renderDiscuss(issue, compact)}
      </>
    );
  };

  const renderRowFooter = (issue: Issue) => {
    if (askOpenId !== issue.id) {
      const reasons = issue.status !== "done" ? issue.looksFinishedReasons : null;
      return reasons && reasons.length > 0 ? (
        <p className="px-3 pb-2 text-xs text-muted-foreground" data-desk-finished-reasons={issue.id}>
          {reasons.join(" ")}
        </p>
      ) : null;
    }
    const target = askTargetOf(issue);
    return (
      <MyTasksAskBox
        id={askBoxId(issue.id)}
        targetName={target?.name ?? null}
        pending={ask.isPending}
        onCancel={() => closeAsk(issue.id)}
        onSubmit={(question) => {
          if (target) ask.mutate({ issue, agent: target, question });
        }}
      />
    );
  };

  if (!selectedCompanyId) {
    return <EmptyState icon={CircleDot} message="Choose an organisation to view your tasks." />;
  }
  if (!deskLoaded) {
    return <DeskSkeleton />;
  }

  if (error && !issues) {
    return <ErrorState error={error} onRetry={() => void refetch()} />;
  }

  const waits = needsMe && ((needsMe.overdueWaits?.length ?? 0) > 0 || (needsMe.expiredCards?.length ?? 0) > 0 || (needsMe.blockingTasks?.length ?? 0) > 0)
    ? needsMe
    : null;
  const nothingNeedsYou = visibleIssues.length === 0 && allDecisionCards.length === 0 && !waits;
  const discussIssue = discussId ? listedIssues.find((issue) => issue.id === discussId) ?? null : null;
  const discussPanel = discussIssue ? (
    <MyTasksDiscussPanel
      id={DISCUSS_PANEL_ID}
      issue={discussIssue}
      agents={agents}
      currentUserId={currentUserId}
      issueLinkState={issueLinkState}
      onReply={async (body, clientRequestId) => {
        await reply.mutateAsync({ issue: discussIssue, body, clientRequestId });
      }}
      onClose={closeDiscuss}
    />
  ) : null;

  const copyTasksText = () =>
    myTasksListText(
      visibleIssues,
      (issue) => myTasksGroupOf(issue, merged.reasonsById.get(issue.id) ?? []),
      (href) => `${window.location.origin}${applyCompanyPrefix(href, companyPrefix)}`,
    );
  // On a phone with tasks listed, the list's own toolbar is the only row: the
  // routine switch and the copy move into its More menu (GRE-5834).
  const toolsInListMenu = isPhone && liveIssues.length > 0;
  const routineMenuItem = (
    <DropdownMenuCheckboxItem checked={showRoutine} onCheckedChange={setShowRoutine} data-desk-routine-menu-item>
      <span className="flex-1">Show routine tasks</span>
      {!showRoutine && routineCount > 0 ? (
        <span className="text-xs text-muted-foreground">{routineCount} hidden</span>
      ) : null}
    </DropdownMenuCheckboxItem>
  );
  // Task tools ride on the Your tasks heading row, on the right, so the
  // page opens on Pinned or Decisions rather than on a row of switches.
  const pageTools = toolsInListMenu ? null : (
    <div className="flex flex-wrap items-center justify-end gap-3">
      <label className="inline-flex items-center gap-2 text-sm">
        <ToggleSwitch
          checked={showRoutine}
          onCheckedChange={setShowRoutine}
          aria-label="Show routine tasks"
          data-desk-routine-toggle
        />
        <span>Show routine tasks</span>
        {!showRoutine && routineCount > 0 ? (
          <span className="text-xs text-muted-foreground" data-desk-routine-hidden>
            {routineCount} hidden
          </span>
        ) : null}
      </label>
      {visibleIssues.length > 0 && (
        <Button
          variant="outline"
          size="sm"
          title="Copy your tasks as a list with links, grouped by who acts next, ready to paste into a message"
          onClick={() => void listCopy.copy(copyTasksText())}
        >
          {listCopy.copied ? <Check className="size-3.5" /> : <ClipboardList className="size-3.5" />}
          <CopyActionLabel copy={listCopy}>Copy as a list</CopyActionLabel>
        </Button>
      )}
    </div>
  );
  const focusLink = (
    <Link to="/decisions/focus" className="text-xs text-muted-foreground hover:text-foreground hover:underline">
      Focus and history
    </Link>
  );

  const memberPicker = isOwner && otherMembers.length > 0 ? (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">View a member's Desk</span>
      <select
        className="rounded-md border border-border bg-background px-2 py-1 text-sm"
        value=""
        aria-label="View a member's Desk"
        onChange={(event) => {
          if (event.target.value) navigate(`/desk?member=${encodeURIComponent(event.target.value)}`);
        }}
      >
        <option value="">Choose…</option>
        {otherMembers.map((m) => (
          <option key={m.principalId} value={m.principalId}>
            {m.user?.name || m.user?.email || m.principalId}
          </option>
        ))}
      </select>
    </label>
  ) : null;

  if (isOwner && viewedMember) {
    return (
      <MemberDeskView
        companyId={selectedCompanyId}
        member={{ userId: viewedMember.principalId, name: viewedMember.user?.name || viewedMember.user?.email || "This member" }}
        currentUserId={currentUserId}
      />
    );
  }

  const page = (
    <div className="min-w-0 flex-1 space-y-6">
      {memberPicker ? <div className="flex justify-end" data-desk-member-picker>{memberPicker}</div> : null}
      {error && <ErrorState error={error} onRetry={() => void refetch()} compact />}
      {decisionsError && (
        <ErrorState
          compact
          error={decisionsError}
          title="Decisions did not load"
          onRetry={() => void refetchDecisions()}
          retrying={decisionsFetching}
        />
      )}
      {/* Pinned holds its slot while it loads and shows its own error there. */}
      {followsLoading ? (
        <DeskSection id="desk-pinned" title="Pinned">
          <DeskRowsSkeleton rows={3} />
        </DeskSection>
      ) : followsError && pinned.length === 0 ? (
        <DeskSection id="desk-pinned" title="Pinned">
          <ErrorState
            compact
            error={followsError}
            title="Pinned tasks did not load"
            onRetry={() => void refetchFollows()}
            retrying={followsFetching}
          />
        </DeskSection>
      ) : pinned.length > 0 ? (
        <DeskSection id="desk-pinned" title="Pinned">
          <DeskPinned
            companyId={selectedCompanyId}
            pinned={pinned}
            issueLinkState={issueLinkState}
            renderActions={(issueId) => {
              const issue = deskIssueById.get(issueId);
              return issue ? renderRowActions(issue, true) : null;
            }}
            renderFooter={(issueId) => {
              const issue = deskIssueById.get(issueId);
              return issue ? renderRowFooter(issue) : null;
            }}
          />
        </DeskSection>
      ) : null}

      <DeskSection
        id="desk-needs-me"
        // The one "needs you" number: the sidebar, phone tab, app icon and
        // Dashboard show it too, and this section lists exactly those items.
        title="Decisions"
        count={needsMe ? decisionsCountOf(needsMe) : decisionsFeed?.count}
        trailing={focusLink}
      >
        {decisionCards.length === 0 && !waits && deskCards.length === 0 ? (
          !decisionsError ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" data-desk-no-decisions>
              <CheckCircle2 className="size-4 shrink-0" aria-hidden />
              No decisions waiting on you.
            </p>
          ) : null
        ) : (
          <>
            {waits ? <NeedsMeList needsMe={waits} includeAssigned={false} /> : null}
            {/* Everything that needs a decision, most urgent first (the feed's order). */}
            {decisionCards.length > 0 ? (
              <div className={isPhone ? "space-y-2" : "space-y-4"} data-desk-decisions>
                {decisionCards.map((card) => (
                  <DecisionFeedCard
                    key={card.id}
                    card={card}
                    companyId={selectedCompanyId}
                    assignableAgents={decisionsFeed?.assignableAgents ?? []}
                    agentMap={agentById}
                    currentUserId={currentUserId}
                    compact={isPhone}
                  />
                ))}
              </div>
            ) : null}
            <AtDeskGroup
              cards={deskCards}
              defaultOpen
              companyId={selectedCompanyId}
              assignableAgents={decisionsFeed?.assignableAgents ?? []}
              agentMap={agentById}
              currentUserId={currentUserId}
            />
          </>
        )}
      </DeskSection>

      {/* Tasks are not decisions: their own section, outside the count. */}
      <DeskSection id="desk-tasks" title="Your tasks" trailing={pageTools}>
        {visibleIssues.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            message={nothingNeedsYou ? "Nothing needs you right now." : "No tasks assigned to you."}
            description={
              pinned.length > 0
                ? "Tasks assigned to you show up here."
                : "Tasks assigned to you show up here. Pin a task on its page to keep it at the top."
            }
            action="Create task"
            onAction={() => openNewIssue()}
          />
        ) : (
          <>
            {liveIssues.length > 0 && (
              <IssuesList
                issues={liveIssues}
                agents={agents}
                projects={projects}
                viewStateKey="paperclip:desk-view"
                defaultSortField={SHOW_TASK_PRIORITY_UI ? "priority" : "due"}
                rowPresentation={ISSUES_ROW_PRESENTATION}
                toolbarPresentation={ISSUES_TOOLBAR_PRESENTATION}
                issueLinkState={issueLinkState}
                searchWithinLoadedIssues
                hideOwnTaskLabel
                customGrouping={groupGrouping}
                issueTagsById={issueTagsById}
                renderRowLeading={renderRowLeading}
                renderRowActions={renderRowActions}
                renderRowFooter={renderRowFooter}
                phoneOneRowToolbar
                copyListText={toolsInListMenu ? copyTasksText : undefined}
                toolbarMenuItems={toolsInListMenu ? routineMenuItem : undefined}
                onUpdateIssue={(id, data) => updateIssue.mutate({ id, data })}
              />
            )}
            {quietIssues.length > 0 && <DeskGoneQuiet issues={quietIssues} />}
          </>
        )}
      </DeskSection>

      <DeskSection id="desk-recent" title="Recently opened">
        <DeskRecent
          entries={visibleRecent}
          loading={recentQuery.isLoading}
          error={recentQuery.error}
          retrying={recentQuery.isFetching}
          onRetry={() => void recentQuery.refetch()}
        />
      </DeskSection>
    </div>
  );

  // One wrapper either way, so opening the panel does not remount the list.
  // Docked: the list keeps the space beside the panel. Overlay: the panel covers it.
  return (
    <div className={discussPanel && !discussOverlay ? "flex items-start gap-4" : undefined}>
      {page}
      {discussPanel}
    </div>
  );
}

/** Open tasks with no work for a week: out of the way, one click to look. */
function DeskGoneQuiet({ issues }: { issues: Issue[] }) {
  const { selectedCompanyId } = useCompany();
  const runStates = useTaskRunStates(selectedCompanyId);
  return (
    <details className="group" data-desk-gone-quiet>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
        <ChevronRight className="size-3.5 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
        Gone quiet ({issues.length})
        <span className="text-xs">No comment, status change, run or document edit for a week.</span>
      </summary>
      <div>
        {issues.map((issue) => {
          const last = lastWorkAt(issue);
          return (
            <EntityRow
              key={issue.id}
              to={`/issues/${issue.identifier ?? issue.id}`}
              leading={<StatusIcon status={issue.status} size="md" queued={runStateForTask(runStates, issue)?.kind === "queued"} />}
              identifier={issue.identifier ?? undefined}
              title={issue.title}
              trailing={last ? (
                <span className="shrink-0 text-xs text-muted-foreground">Last work {relativeTime(new Date(last))}</span>
              ) : null}
            />
          );
        })}
      </div>
    </details>
  );
}

function DeskSection({
  id,
  title,
  count,
  trailing,
  children,
}: {
  id: string;
  title: string;
  count?: number;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="scroll-mt-4 space-y-3" data-desk-section={id}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="text-base font-semibold">
          {title}
          {count ? (
            <span className="ml-2 text-sm font-semibold tabular-nums text-muted-foreground" data-desk-section-count>
              {count}
            </span>
          ) : null}
        </h2>
        {trailing}
      </div>
      {children}
    </section>
  );
}

function DeskPinned({
  companyId,
  pinned,
  issueLinkState,
  renderActions,
  renderFooter,
}: {
  companyId: string;
  pinned: IssueFollowWithRollup[];
  issueLinkState: unknown;
  /** Row actions for a pinned task that also needs you, so pinning never hides them. */
  renderActions: (issueId: string) => ReactNode;
  renderFooter: (issueId: string) => ReactNode;
}) {
  const runStates = useTaskRunStates(companyId);
  return (
    <ul className="grid gap-3 lg:grid-cols-2">
      {pinned.map(({ issueId, issue, counts, latestUpdates }) => (
        <li key={issueId} className="min-w-0 rounded-lg border border-border p-3" data-desk-follow={issueId}>
          <div className="mb-2 flex min-w-0 items-center gap-2">
            <StatusIcon status={issue.status} size="md" queued={runStateForTask(runStates, { id: issueId, status: issue.status })?.kind === "queued"} />
            {SHOW_TASK_PRIORITY_UI && issue.priority !== "medium" ? <PriorityIcon priority={issue.priority} /> : null}
            <Link
              to={`/issues/${issue.identifier ?? issueId}`}
              state={issueLinkState}
              className="min-w-0 flex-1 truncate text-sm font-medium hover:underline"
            >
              {issue.title}
            </Link>
            {issue.identifier ? (
              <span className="hidden shrink-0 font-mono text-xs text-muted-foreground sm:inline">{issue.identifier}</span>
            ) : null}
            <FollowTaskToggle
              variant="icon"
              issue={{ id: issueId, companyId, identifier: issue.identifier, title: issue.title }}
            />
          </div>
          <FollowRollupSummary counts={counts} latestUpdates={latestUpdates} />
          {(() => {
            const actions = renderActions(issueId);
            return actions ? (
              <div className="mt-2 flex flex-wrap items-center gap-1" data-desk-pinned-actions={issueId}>{actions}</div>
            ) : null;
          })()}
          {renderFooter(issueId)}
          {counts.total > 1 ? (
            <Link
              to={`/issues/${issue.identifier ?? issueId}/tree`}
              data-desk-follow-tree={issueId}
              className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
            >
              <Network className="size-3.5" aria-hidden="true" />
              Open tree
            </Link>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function DeskRecent({
  entries,
  loading,
  error,
  retrying,
  onRetry,
}: {
  entries: RecentlyOpenedIssue[];
  loading: boolean;
  error: unknown;
  retrying: boolean;
  onRetry: () => void;
}) {
  const { selectedCompanyId } = useCompany();
  // A queued run shows a clock, not the in-progress spinner (GRE-2246).
  const runStates = useTaskRunStates(selectedCompanyId);
  // Loading and failed must not read as "you have opened nothing".
  if (loading) return <DeskRowsSkeleton rows={3} />;
  if (error && entries.length === 0) {
    return <ErrorState compact error={error} title="Recently opened did not load" onRetry={onRetry} retrying={retrying} />;
  }
  if (entries.length === 0) {
    return <p className="text-sm text-muted-foreground">Tasks you open show up here, on any device.</p>;
  }
  return (
    <div>
      {entries.map(({ issueId, issue, viewedAt }) => (
        <EntityRow
          key={issueId}
          to={`/issues/${issue.identifier ?? issueId}`}
          leading={<StatusIcon status={issue.status} size="md" queued={runStateForTask(runStates, { id: issueId, status: issue.status })?.kind === "queued"} />}
          identifier={issue.identifier ?? undefined}
          title={issue.title}
          trailing={<span className="shrink-0 text-xs text-muted-foreground">{relativeTime(viewedAt)}</span>}
        />
      ))}
    </div>
  );
}

/** Placeholder rows the height of an EntityRow, so the list lands without a jump. */
function DeskRowsSkeleton({ rows }: { rows: number }) {
  return (
    <div className="space-y-1" aria-hidden="true" data-desk-rows-skeleton>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

/** The Desk's own shape while it loads: the same sections and headings, so nothing moves. */
function DeskSkeleton() {
  return (
    <div className="min-w-0 flex-1 space-y-6" role="status" aria-busy="true" aria-label="Loading your Desk" data-desk-skeleton>
      <DeskSection id="desk-needs-me-loading" title="Decisions">
        <div className="space-y-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      </DeskSection>
      <DeskSection id="desk-tasks-loading" title="Your tasks" trailing={<Skeleton className="h-8 w-56" />}>
        <DeskRowsSkeleton rows={5} />
      </DeskSection>
      <DeskSection id="desk-recent-loading" title="Recently opened">
        <DeskRowsSkeleton rows={3} />
      </DeskSection>
    </div>
  );
}
