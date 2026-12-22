import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type {
  IssueRelatedWorkDirection,
  IssueRelatedWorkItem,
  IssueRelatedWorkSummary,
} from "@greatstone/shared";
import { issuesApi } from "../api/issues";
import { queryKeys } from "../lib/queryKeys";
import { Button } from "@/components/ui/button";
import { IssueReferencePill } from "./IssueReferencePill";
import { ExternalObjectPill } from "./ExternalObjectPill";
import type { IssueExternalObjectGroup } from "../hooks/useIssueExternalObjects";
import { externalObjectToneSeverity } from "../lib/external-objects";
import { Badge } from "@/components/ui/badge";

type GroupedSource = {
  label: string;
  count: number;
  sampleMatchedText: string | null;
};

function groupSourcesByLabel(sources: IssueRelatedWorkItem["sources"]): GroupedSource[] {
  const groups = new Map<string, GroupedSource>();
  for (const source of sources) {
    const existing = groups.get(source.label);
    if (existing) {
      existing.count += 1;
    } else {
      groups.set(source.label, {
        label: source.label,
        count: 1,
        sampleMatchedText: source.matchedText ?? null,
      });
    }
  }
  return Array.from(groups.values());
}

const RELATED_WORK_PAGE_SIZE = 50;

/**
 * Issue reads carry the first 20 rows each way plus a total. The rest loads
 * from the paged endpoint when the person asks for more, then on scroll
 * (GRE-9593).
 */
function useRemainingRelatedWork({
  issueId,
  direction,
  preview,
  total,
}: {
  issueId?: string;
  direction: IssueRelatedWorkDirection;
  preview: IssueRelatedWorkItem[];
  total: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const query = useInfiniteQuery({
    queryKey: queryKeys.issues.relatedWork(issueId ?? "", direction, total),
    queryFn: ({ pageParam }) =>
      issuesApi.listRelatedWork(issueId!, {
        direction,
        offset: pageParam as number,
        limit: RELATED_WORK_PAGE_SIZE,
      }),
    initialPageParam: preview.length,
    getNextPageParam: (lastPage) => lastPage.nextOffset ?? undefined,
    enabled: Boolean(issueId) && expanded,
  });

  const items = useMemo(() => {
    const seen = new Set(preview.map((item) => item.issue.id));
    const merged = [...preview];
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) {
        if (seen.has(item.issue.id)) continue;
        seen.add(item.issue.id);
        merged.push(item);
      }
    }
    return merged;
  }, [preview, query.data]);

  const exhausted = Boolean(query.data) && !query.hasNextPage && !query.isError;
  const hasMore = Boolean(issueId) && items.length < total && !exhausted;
  const loading = query.isFetching;
  const loadMore = () => {
    if (!expanded) {
      setExpanded(true);
      return;
    }
    if (query.isError) {
      void (query.data ? query.fetchNextPage() : query.refetch());
      return;
    }
    if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
  };

  return { items, hasMore, loading, error: query.isError, expanded, loadMore };
}

function LoadMoreRow({
  shown,
  total,
  loading,
  error,
  autoLoad,
  onLoadMore,
}: {
  shown: number;
  total: number;
  loading: boolean;
  error: boolean;
  autoLoad: boolean;
  onLoadMore: () => void;
}) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  onLoadMoreRef.current = onLoadMore;

  useEffect(() => {
    const node = sentinelRef.current;
    if (!autoLoad || loading || error || !node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onLoadMoreRef.current();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [autoLoad, loading, error]);

  return (
    <div ref={sentinelRef} className="flex flex-wrap items-center gap-2 pt-1">
      <span className="text-xs text-muted-foreground tabular-nums">
        Showing {shown} of {total}
      </span>
      {error ? (
        <span className="text-xs text-muted-foreground">Couldn't load more.</span>
      ) : null}
      <Button type="button" variant="outline" size="sm" onClick={onLoadMore} disabled={loading}>
        {loading ? "Loading…" : error ? "Retry" : `Show more (${total - shown} left)`}
      </Button>
    </div>
  );
}

function Section({
  title,
  description,
  issueId,
  direction,
  items: preview,
  total: totalFromIssue,
  emptyLabel,
}: {
  title: string;
  description: string;
  issueId?: string;
  direction: IssueRelatedWorkDirection;
  items: IssueRelatedWorkItem[];
  total?: number;
  emptyLabel: string;
}) {
  const total = Math.max(totalFromIssue ?? preview.length, preview.length);
  const remaining = useRemainingRelatedWork({ issueId, direction, preview, total });
  const items = remaining.items;

  return (
    <section className="space-y-3 rounded-lg border border-border p-3">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">
          {title}
          {total > 0 ? (
            <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{total}</span>
          ) : null}
        </h3>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyLabel}</p>
      ) : (
        <ul className="-mx-1 flex flex-col">
          {items.map((item) => {
            const groupedSources = groupSourcesByLabel(item.sources);
            const showTitle = item.issue.identifier !== item.issue.title;
            return (
              <li
                key={item.issue.id}
                className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-md px-1 py-1.5 hover:bg-accent/40"
              >
                <IssueReferencePill issue={item.issue} />
                {showTitle ? (
                  <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                    {item.issue.title}
                  </span>
                ) : null}
                <div className="flex flex-wrap items-center gap-1.5">
                  {groupedSources.map((group) => (
                    <Badge variant="outline"
                      key={`${item.issue.id}:${group.label}`}
                      className="border-border bg-muted/40 text-muted-foreground"
                      title={group.sampleMatchedText ?? undefined}
                    >
                      <span>{group.label}</span>
                      {group.count > 1 ? (
                        <span className="tabular-nums text-(length:--text-nano) font-medium">×{group.count}</span>
                      ) : null}
                    </Badge>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {remaining.hasMore ? (
        <LoadMoreRow
          shown={items.length}
          total={total}
          loading={remaining.loading}
          error={remaining.error}
          autoLoad={remaining.expanded}
          onLoadMore={remaining.loadMore}
        />
      ) : null}
    </section>
  );
}

function ExternalObjectsSection({
  groups,
  isLoading,
  isError,
  onRetry,
}: {
  groups: IssueExternalObjectGroup[];
  isLoading: boolean;
  isError: boolean;
  onRetry?: () => void;
}) {
  // Severity-first sort with most-recently-changed as the secondary sort.
  const sorted = [...groups].sort((a, b) => {
    const aTone = externalObjectToneSeverity(a.pill.statusCategory ? a.group.object?.statusTone ?? null : null);
    const bTone = externalObjectToneSeverity(b.pill.statusCategory ? b.group.object?.statusTone ?? null : null);
    if (aTone !== bTone) return bTone - aTone;
    const aChanged = a.group.object?.lastChangedAt ?? a.group.object?.lastResolvedAt ?? "";
    const bChanged = b.group.object?.lastChangedAt ?? b.group.object?.lastResolvedAt ?? "";
    return aChanged < bChanged ? 1 : aChanged > bChanged ? -1 : 0;
  });

  return (
    <section className="space-y-3 rounded-lg border border-border p-3">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">Linked work</h3>
        <p className="text-xs text-muted-foreground">
          Work in other systems that this task points to: pull requests, deployments, tickets and more.
        </p>
      </div>

      {isError ? (
        <p className="text-xs text-muted-foreground">
          Couldn't load linked work.{" "}
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="text-primary underline-offset-2 hover:underline"
            >
              Retry
            </button>
          ) : null}
        </p>
      ) : isLoading ? (
        <p className="text-xs text-muted-foreground">Loading linked work…</p>
      ) : sorted.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          This task does not link to any work elsewhere yet.
        </p>
      ) : (
        <ul className="-mx-1 flex flex-col">
          {sorted.map(({ pill, mentionCount, sourceLabels, group }) => {
            const object = group.object;
            return (
              <li
                key={object?.id ?? `${pill.providerKey}:${pill.objectType}:${pill.url ?? "anon"}`}
                className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-md px-1 py-1.5 hover:bg-accent/40"
              >
                <ExternalObjectPill object={pill} sourceCount={mentionCount} sourceSummary={sourceLabels.join(", ")} />
                {pill.displayTitle ? (
                  <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                    {pill.displayTitle}
                  </span>
                ) : null}
                <div className="flex flex-wrap items-center gap-1.5">
                  {sourceLabels.map((label) => (
                    <Badge variant="outline"
                      key={`${object?.id ?? pill.url ?? label}:${label}`}
                      className="border-border bg-muted/40 text-muted-foreground"
                    >
                      <span>{label}</span>
                    </Badge>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function IssueRelatedWorkPanel({
  issueId,
  relatedWork,
  externalObjectsEnabled = true,
  externalObjects,
  externalObjectsLoading,
  externalObjectsError,
  onRetryExternalObjects,
}: {
  /** Enables loading the rows past the inline preview. */
  issueId?: string;
  relatedWork?: IssueRelatedWorkSummary | null;
  externalObjectsEnabled?: boolean;
  externalObjects?: IssueExternalObjectGroup[];
  externalObjectsLoading?: boolean;
  externalObjectsError?: boolean;
  onRetryExternalObjects?: () => void;
}) {
  const outbound = relatedWork?.outbound ?? [];
  const inbound = relatedWork?.inbound ?? [];

  return (
    <div className="space-y-3">
      <Section
        title="References"
        description="Other tasks this task currently points at in its title, description, comments, or documents."
        issueId={issueId}
        direction="outbound"
        items={outbound}
        total={relatedWork?.outboundTotal}
        emptyLabel="This task does not reference any other tasks yet."
      />
      {externalObjectsEnabled ? (
        <ExternalObjectsSection
          groups={externalObjects ?? []}
          isLoading={Boolean(externalObjectsLoading)}
          isError={Boolean(externalObjectsError)}
          onRetry={onRetryExternalObjects}
        />
      ) : null}
      <Section
        title="Referenced by"
        description="Other tasks that currently point at this task."
        issueId={issueId}
        direction="inbound"
        items={inbound}
        total={relatedWork?.inboundTotal}
        emptyLabel="No other tasks reference this task yet."
      />
    </div>
  );
}
