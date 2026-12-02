import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Hammer, ListTodo, Plus, X } from "lucide-react";
import { buildsApi, type Build } from "@/api/builds";
import { issuesApi } from "@/api/issues";
import { prototypesApi } from "@/api/prototypes";
import { EmptyState } from "@/components/EmptyState";
import { PrototypeList } from "@/components/prototypes/PrototypeList";
import { StatusIcon } from "@/components/StatusIcon";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useDialogActions } from "@/context/DialogContext";
import { useOptionalToastActions } from "@/context/ToastContext";
import { queryKeys } from "@/lib/queryKeys";
import { Link } from "@/lib/router";
import { formatDate } from "@/lib/utils";

// Builds (John, 30 Nov): a project or client holds builds, and a build holds
// tasks. A build is a task marked as one (a prototype, demo or portal); its
// tasks are its subtasks, so "Add task" creates a subtask of the build.

type Scope = { projectId?: string; organisationId?: string };

function useBuilds(companyId: string | null | undefined, scope: Scope) {
  const params = { projectId: scope.projectId, organisationId: scope.organisationId };
  return useQuery({
    queryKey: queryKeys.builds.list(companyId ?? "", params),
    queryFn: () => buildsApi.list(companyId!, params),
    enabled: !!companyId && !!(scope.projectId || scope.organisationId),
  });
}

/** The count on a project's Prototypes and builds tab; shares the tab's query. */
export function useBuildCount(companyId: string | null | undefined, projectId: string | null | undefined): number | undefined {
  return useBuilds(companyId, { projectId: projectId ?? undefined }).data?.builds.length;
}

function tasksLabel(tasks: Build["tasks"]): string {
  if (tasks.total === 0) return "No tasks yet";
  const all = `${tasks.total} task${tasks.total === 1 ? "" : "s"}`;
  return tasks.open > 0 ? `${all}, ${tasks.open} open` : `${all}, all done`;
}

/**
 * A project's or client's Prototypes and builds: every build with its tasks
 * and a way to add one, then the prototype sites that can be shared with a client.
 */
export function BuildsSection({ companyId, projectId, organisationId }: { companyId: string } & Scope) {
  const query = useBuilds(companyId, { projectId, organisationId });
  const builds = query.data?.builds ?? [];

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="builds-heading" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="builds-heading" className="text-sm font-semibold">Prototypes and builds</h2>
            <p className="text-sm text-muted-foreground">
              {projectId
                ? "Every prototype, demo and portal built in this project. Add a task to a build to keep its work together."
                : "Every prototype, demo and portal built for this client, across its projects."}
            </p>
          </div>
          {projectId ? <MarkBuild companyId={companyId} projectId={projectId} builds={builds} /> : null}
        </div>
        {query.isLoading ? <p className="text-sm text-muted-foreground">Loading builds…</p> : null}
        {query.error ? <p className="text-sm text-destructive" role="alert">Could not load builds. Try again.</p> : null}
        {!query.isLoading && !query.error && builds.length === 0 ? (
          <EmptyState
            icon={Hammer}
            message={projectId
              ? "No builds in this project yet. Use Mark a task as a build to add the task a prototype or demo is built on."
              : "No builds for this client yet. Builds show here once one of the client's projects has one."}
          />
        ) : null}
        {builds.length > 0 ? (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Builds">
            {builds.map((build) => (
              <BuildCard key={build.issue.id} companyId={companyId} build={build} showProject={!projectId} />
            ))}
          </ul>
        ) : null}
      </section>
      <SharedPrototypes companyId={companyId} projectId={projectId} organisationId={organisationId} />
    </div>
  );
}

/** Prototype sites (link deliverables) with their client portal sharing; nothing when there are none. */
function SharedPrototypes({ companyId, projectId, organisationId }: { companyId: string } & Scope) {
  const params = { organisationId, projectId };
  const query = useQuery({
    queryKey: queryKeys.prototypes.list(companyId, params),
    queryFn: () => prototypesApi.list(companyId, params),
  });
  if (!query.data?.prototypes.length) return null;
  return (
    <section aria-labelledby="shared-prototypes-heading" className="flex flex-col gap-3">
      <div>
        <h2 id="shared-prototypes-heading" className="text-sm font-semibold">Prototype sites</h2>
        <p className="text-sm text-muted-foreground">Registered prototype sites, with whether the client sees them in their portal.</p>
      </div>
      <PrototypeList companyId={companyId} projectId={projectId} organisationId={organisationId} />
    </section>
  );
}

function BuildCard({ companyId, build, showProject }: { companyId: string; build: Build; showProject: boolean }) {
  const { openNewIssue } = useDialogActions();
  const queryClient = useQueryClient();
  const toast = useOptionalToastActions();
  const remove = useMutation({
    mutationFn: () => buildsApi.set(companyId, build.issue.id, false),
    onSuccess: () => {
      toast?.pushToast({ title: `${build.issue.identifier ?? "Task"} is no longer listed as a build`, tone: "success" });
      void queryClient.invalidateQueries({ queryKey: queryKeys.builds.all(companyId) });
    },
    onError: (error) => toast?.pushToast({ title: "That did not work", body: error instanceof Error ? error.message : undefined, tone: "error" }),
  });
  const taskPath = `/issues/${build.issue.identifier ?? build.issue.id}`;

  return (
    <li className="flex flex-col overflow-hidden rounded-lg border border-border bg-card" data-testid="build-card">
      <BuildPreview build={build} />
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Link to={taskPath} className="block break-words text-sm font-semibold hover:underline">{build.issue.title}</Link>
            <p className="text-xs text-muted-foreground">{build.issue.identifier}</p>
          </div>
          <StatusIcon status={build.issue.status} showLabel size="sm" />
        </div>
        <dl className="space-y-1 text-xs">
          {([
            ...(showProject ? [["Project", build.project?.name ?? "None"]] as const : []),
            ["Tasks", tasksLabel(build.tasks)],
            ["Owner", build.owner?.name ?? "Unassigned"],
            ["Files", build.workProductCount === 0 ? "None yet" : `${build.workProductCount} saved`],
            ["Updated", formatDate(build.updatedAt)],
          ] as const).map(([label, value]) => (
            <div key={label} className="flex gap-3"><dt className="w-16 shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 break-words">{value}</dd></div>
          ))}
        </dl>
        <div className="mt-auto flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => openNewIssue({
              projectId: build.project?.id,
              parentId: build.issue.id,
              parentIdentifier: build.issue.identifier ?? undefined,
              parentTitle: build.issue.title,
            })}
          >
            <Plus />Add task
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link to={taskPath}><ListTodo />Open build</Link>
          </Button>
          {build.url ? (
            <Button asChild size="sm" variant="outline">
              <a href={build.url} target="_blank" rel="noopener noreferrer"><ExternalLink />{build.urlLabel ?? "Open link"}</a>
            </Button>
          ) : null}
          {build.source === "marked" ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
              aria-label={`Remove ${build.issue.title} from builds`}
            >
              <X />Not a build
            </Button>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/** The newest screenshot saved on the build, opening its live link (or the image) in a new tab. */
function BuildPreview({ build }: { build: Build }) {
  const image = build.previewImagePath
    ? <img src={build.previewImagePath} alt="" className="h-full w-full object-cover object-top" loading="lazy" />
    : (
      <span className="flex h-full flex-col items-center justify-center gap-1 p-4 text-center text-sm text-muted-foreground">
        <Hammer className="size-5" aria-hidden />
        No preview yet. GSAM takes one once the build has a preview link.
      </span>
    );
  const href = build.url ?? build.previewImagePath;
  if (!href) return <div className="aspect-video bg-muted">{image}</div>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="block aspect-video bg-muted"
      aria-label={build.url ? `Open ${build.issue.title} in a new tab` : `Open the preview of ${build.issue.title}`}
    >
      {image}
    </a>
  );
}

/** Mark one of the project's tasks as a build. */
function MarkBuild({ companyId, projectId, builds }: { companyId: string; projectId: string; builds: Build[] }) {
  const [open, setOpen] = useState(false);
  const [issueId, setIssueId] = useState("");
  const queryClient = useQueryClient();
  const toast = useOptionalToastActions();
  const tasks = useQuery({
    queryKey: ["builds", companyId, "candidates", projectId],
    queryFn: () => issuesApi.listCompact(companyId, { projectId }),
    enabled: open,
  });
  const taken = useMemo(() => new Set(builds.map((build) => build.issue.id)), [builds]);
  const candidates = useMemo(
    () => (tasks.data ?? [])
      .filter((task) => !taken.has(task.id) && task.status !== "cancelled")
      .sort((a, b) => a.title.localeCompare(b.title)),
    [tasks.data, taken],
  );
  const mark = useMutation({
    mutationFn: (id: string) => buildsApi.set(companyId, id, true),
    onSuccess: () => {
      toast?.pushToast({ title: "Added to builds", tone: "success" });
      setIssueId("");
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.builds.all(companyId) });
    },
    onError: (error) => toast?.pushToast({ title: "That did not work", body: error instanceof Error ? error.message : undefined, tone: "error" }),
  });

  if (!open) {
    return <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Hammer />Mark a task as a build</Button>;
  }
  return (
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <NativeSelect
        aria-label="Task to mark as a build"
        value={issueId}
        onChange={(event) => setIssueId(event.target.value)}
        className="h-9 min-w-0 flex-1 text-sm sm:w-80 sm:flex-none"
        disabled={tasks.isLoading}
      >
        <option value="">{tasks.isLoading ? "Loading tasks…" : "Choose a task"}</option>
        {candidates.map((task) => (
          <option key={task.id} value={task.id}>{task.identifier ? `${task.identifier} ${task.title}` : task.title}</option>
        ))}
      </NativeSelect>
      <Button size="sm" disabled={!issueId || mark.isPending} onClick={() => mark.mutate(issueId)}>Add</Button>
      <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setIssueId(""); }}>Cancel</Button>
    </div>
  );
}
