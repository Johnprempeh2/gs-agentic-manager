import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, List, MessageSquare, Network } from "lucide-react";
import type { ProjectFocus, ProjectFocusItem, ProjectFocusNextStep } from "@greatstone/shared";
import { Button } from "@/components/ui/button";
import { Link } from "@/lib/router";
import { issuesApi } from "../../api/issues";
import { queryKeys } from "../../lib/queryKeys";
import { cn, relativeTime } from "../../lib/utils";
import { useFollowIssue } from "../../hooks/useIssueFollows";
import { TASK_PAGE_QUERY } from "../../pages/TaskDefaultView";
import { ErrorState } from "../ErrorState";
import { FollowTaskButton } from "../FollowTask";
import { StatusIcon } from "../StatusIcon";

/** A focus row opens the task's own page, where its chat is, never its tree. */
export function focusTaskHref(issue: { id: string; identifier: string | null }) {
  return `/issues/${issue.identifier ?? issue.id}${TASK_PAGE_QUERY}`;
}

function stepDotClass(step: ProjectFocusNextStep) {
  if (step.onYou) return "bg-status-alert";
  if (step.kind === "blocked") return "bg-status-danger";
  if (step.kind === "agent_working") return "bg-status-running";
  if (step.kind === "done") return "bg-status-success";
  return "bg-muted-foreground";
}

function NextStep({ step }: { step: ProjectFocusNextStep }) {
  return (
    <span
      className={cn("flex min-w-0 max-w-full items-center gap-1.5 text-sm", step.onYou ? "font-medium text-foreground" : "text-muted-foreground")}
      data-focus-next-step={step.kind}
    >
      <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", stepDotClass(step))} />
      <span className="truncate">{step.text}</span>
    </span>
  );
}

function PinToggle({ companyId, projectId, item }: { companyId: string; projectId: string; item: ProjectFocusItem }) {
  const queryClient = useQueryClient();
  const mutation = useFollowIssue(companyId);
  const taskName = item.issue.identifier ?? item.issue.title;
  const pending = mutation.isPending && mutation.variables?.issueId === item.issue.id;
  const pinned = pending ? mutation.variables!.follow : item.pinned;
  return (
    <FollowTaskButton
      variant="icon"
      following={pinned}
      pending={pending}
      taskName={taskName}
      onToggle={(follow) =>
        mutation.mutate(
          { issueId: item.issue.id, follow, title: taskName },
          { onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.projectFocus(companyId, projectId) }) },
        )}
    />
  );
}

function FocusRow({ companyId, projectId, item }: { companyId: string; projectId: string; item: ProjectFocusItem }) {
  const { issue, lastMessage } = item;
  return (
    <li className="group relative flex min-w-0 items-start gap-3 rounded-lg border border-border p-3 hover:bg-accent/40" data-focus-row={issue.id}>
      <StatusIcon status={issue.status} size="sm" className="mt-0.5" />
      <div className="min-w-0 flex-1 space-y-1">
        <Link to={focusTaskHref(issue)} className="block min-w-0 truncate text-sm font-medium text-foreground after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
          {issue.identifier ? <span className="mr-1.5 text-muted-foreground">{issue.identifier}</span> : null}
          {issue.title}
        </Link>
        <NextStep step={item.nextStep} />
        {lastMessage ? (
          <p className="truncate text-xs text-muted-foreground" data-focus-last-message="">
            <span className="font-medium">{lastMessage.author}:</span> {lastMessage.excerpt}
          </p>
        ) : null}
      </div>
      <div className="relative z-raised flex shrink-0 items-center gap-1">
        {item.lastTouchedAt ? (
          <span className="hidden text-xs text-muted-foreground sm:inline">{relativeTime(item.lastTouchedAt)}</span>
        ) : null}
        <PinToggle companyId={companyId} projectId={projectId} item={item} />
      </div>
    </li>
  );
}

function FocusSection({
  id,
  title,
  hint,
  count,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3" data-focus-section={id}>
      <div className="space-y-0.5">
        <h3 id={id} className="text-base font-semibold">
          {title}
          {count ? <span className="ml-2 text-sm tabular-nums text-muted-foreground">{count}</span> : null}
        </h3>
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** The one task to go back to, large, with what it needs and a single way in. */
function ContinueCard({ item, companyId, projectId }: { item: ProjectFocusItem; companyId: string; projectId: string }) {
  const { issue, lastMessage } = item;
  return (
    <section
      aria-labelledby="focus-continue"
      className="rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5"
      data-focus-continue={issue.id}
    >
      <div className="flex items-start justify-between gap-3">
        <p id="focus-continue" className="text-xs font-medium uppercase tracking-(--tracking-caps) text-muted-foreground">
          Pick up where you left off
          {item.lastTouchedAt ? <span className="normal-case tracking-normal">{` · ${relativeTime(item.lastTouchedAt)}`}</span> : null}
        </p>
        <PinToggle companyId={companyId} projectId={projectId} item={item} />
      </div>
      <h3 className="mt-2 flex min-w-0 items-start gap-2 text-lg font-semibold">
        <StatusIcon status={issue.status} className="mt-1" />
        <span className="min-w-0">
          {issue.identifier ? <span className="mr-2 font-normal text-muted-foreground">{issue.identifier}</span> : null}
          {issue.title}
        </span>
      </h3>
      <div className="mt-3 space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">What it needs next</p>
        <NextStep step={item.nextStep} />
      </div>
      {lastMessage ? (
        <blockquote className="mt-3 border-l-2 border-border pl-3 text-sm text-muted-foreground" data-focus-last-message="">
          <span className="font-medium text-foreground">{lastMessage.author}</span>
          <span>{` · ${relativeTime(lastMessage.at)}`}</span>
          <p className="mt-0.5 line-clamp-2">{lastMessage.excerpt}</p>
        </blockquote>
      ) : null}
      <Button asChild className="mt-4" data-focus-continue-button="">
        <Link to={focusTaskHref(issue)}>
          <MessageSquare />
          Continue in the chat
          <ArrowRight />
        </Link>
      </Button>
    </section>
  );
}

function RowList({ items, companyId, projectId }: { items: ProjectFocusItem[]; companyId: string; projectId: string }) {
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <FocusRow key={item.issue.id} companyId={companyId} projectId={projectId} item={item} />
      ))}
    </ul>
  );
}

/**
 * "My work" on a project: the way straight back into what you were doing.
 * The task you last touched comes first with what it needs next, then the
 * work waiting on you, your pins here and your other recent chats. The tree
 * and the full task list stay one click away for the whole picture.
 */
export function ProjectMyWork({
  companyId,
  projectId,
  projectRef,
  projectPin,
}: {
  companyId: string;
  projectId: string;
  projectRef: string;
  /** The project's own pin (a star in the API): it keeps the project in the sidebar. */
  projectPin?: ReactNode;
}) {
  const query = useQuery({
    queryKey: queryKeys.projectFocus(companyId, projectId),
    queryFn: () => issuesApi.getProjectFocus(companyId, projectId),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  const links = (
    <div className="flex flex-wrap items-center gap-2" data-focus-whole-project="">
      <span className="text-sm text-muted-foreground">The whole project:</span>
      <Button asChild variant="outline" size="sm">
        <Link to={`/projects/${projectRef}/tree`}>
          <Network />
          Project tree
        </Link>
      </Button>
      <Button asChild variant="outline" size="sm">
        <Link to={`/projects/${projectRef}/issues`}>
          <List />
          All tasks
        </Link>
      </Button>
      {projectPin}
    </div>
  );

  if (query.isLoading) {
    return (
      <div className="space-y-3" aria-busy="true" data-focus-loading="">
        <div className="h-40 animate-pulse rounded-xl bg-muted" />
        <div className="h-16 animate-pulse rounded-lg bg-muted" />
        <div className="h-16 animate-pulse rounded-lg bg-muted" />
      </div>
    );
  }
  if (query.error || !query.data) {
    return (
      <ErrorState
        compact
        error={query.error ?? new Error("Your work in this project did not load.")}
        title="Your work in this project did not load"
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  return <ProjectMyWorkView data={query.data} companyId={companyId} projectId={projectId} links={links} />;
}

/** The view itself, split out so tests can render it from a fixture. */
export function ProjectMyWorkView({
  data,
  companyId,
  projectId,
  links,
}: {
  data: ProjectFocus;
  companyId: string;
  projectId: string;
  links?: ReactNode;
}) {
  const hero = data.recent[0] ?? data.needsYou[0] ?? data.pinned[0] ?? null;
  const shown = new Set(hero ? [hero.issue.id] : []);
  const needsYou = data.needsYou.filter((item) => !shown.has(item.issue.id));
  needsYou.forEach((item) => shown.add(item.issue.id));
  const pinned = data.pinned.filter((item) => !shown.has(item.issue.id));
  pinned.forEach((item) => shown.add(item.issue.id));
  const recent = data.recent.filter((item) => !shown.has(item.issue.id));

  if (!hero) {
    return (
      <div className="space-y-6" data-project-my-work="">
        <div className="rounded-xl border border-dashed border-border p-6 text-center" data-focus-empty="">
          <p className="text-base font-semibold">Nothing of yours here yet</p>
          <p className="mx-auto mt-1 max-w-prose text-sm text-muted-foreground">
            Open a task in this project, write in its chat or pin it, and it shows up here so you can get straight back to it.
          </p>
        </div>
        {links}
      </div>
    );
  }

  return (
    <div className="space-y-8" data-project-my-work="">
      <ContinueCard item={hero} companyId={companyId} projectId={projectId} />
      {needsYou.length > 0 ? (
        <FocusSection id="focus-needs-you" title="Waiting on you" count={needsYou.length}>
          <RowList items={needsYou} companyId={companyId} projectId={projectId} />
        </FocusSection>
      ) : null}
      {pinned.length > 0 ? (
        <FocusSection id="focus-pinned" title="Pinned">
          <RowList items={pinned} companyId={companyId} projectId={projectId} />
        </FocusSection>
      ) : !hero.pinned ? (
        <p className="text-sm text-muted-foreground" data-focus-pin-hint="">
          Pin the tasks you keep coming back to: they stay here, in your sidebar and at the top of your Desk.
        </p>
      ) : null}
      {recent.length > 0 ? (
        <FocusSection id="focus-recent" title="Your recent chats">
          <RowList items={recent} companyId={companyId} projectId={projectId} />
        </FocusSection>
      ) : null}
      {links}
    </div>
  );
}
