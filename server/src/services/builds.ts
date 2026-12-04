import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agents, authUsers, issueBuilds, issues, issueWorkProducts, pipelineCaseProjectLinks, pipelineCases, projects } from "@greatstone/db";
import { buildsQuerySchema, type Build, type BuildsQuery } from "@greatstone/shared";
import { notFound } from "../errors.js";

// Builds (John, 30 Nov): a project or client holds builds, and a build holds
// tasks. A build is a task marked as one, or a task that owns a prototype
// deliverable (unless a person took it off the list). Its tasks are its
// subtasks. See packages/shared/src/builds.ts.

const isPrototypeDeliverable = sql`${issueWorkProducts.type} = 'deliverable' and ${issueWorkProducts.metadata}->>'kind' = 'prototype'`;

const PREVIEW_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const ATTACHMENT_ID = /^[0-9a-f-]{36}$/i;

type PreviewRow = {
  type: string;
  contentType: string | null;
  attachmentId: string | null;
  screenshotAttachmentId: string | null;
  screenshotCapturedAt: string | null;
  createdAt: Date;
};

/**
 * The card's preview: the newest picture of the build, whether GSAM took it of
 * the build's live link or an agent saved it on the task as an image.
 */
function previewImagePath(rows: PreviewRow[]): string | null {
  let best: { id: string; at: number } | null = null;
  const consider = (id: string | null, at: number) => {
    if (!id || !ATTACHMENT_ID.test(id) || Number.isNaN(at)) return;
    if (!best || at > best.at) best = { id, at };
  };
  for (const row of rows) {
    if (row.screenshotAttachmentId) {
      consider(row.screenshotAttachmentId, row.screenshotCapturedAt ? Date.parse(row.screenshotCapturedAt) : row.createdAt.getTime());
    }
    if (row.type === "artifact" && PREVIEW_IMAGE_TYPES.has((row.contentType ?? "").toLowerCase())) {
      consider(row.attachmentId, row.createdAt.getTime());
    }
  }
  const found = best as { id: string; at: number } | null;
  return found ? `/api/attachments/${found.id}/content` : null;
}

/** The build's live link is a preview link or a prototype deliverable (newest first). */
function isLiveLink(item: { type: string; kind: string | null; url: string | null }) {
  return !!item.url && (item.type === "preview_url" || (item.type === "deliverable" && item.kind === "prototype"));
}

const HOUR_MS = 3_600_000;
/** Retake a screenshot after new work on the build, at most this often. */
export const BUILD_SCREENSHOT_ACTIVITY_GAP_MS = 6 * HOUR_MS;
/** Retake every screenshot at least this often, for a redeploy nobody registered. */
export const BUILD_SCREENSHOT_MAX_AGE_MS = 7 * 24 * HOUR_MS;
/** Wait this long after a failed capture (site down or private) before trying again. */
export const BUILD_SCREENSHOT_RETRY_MS = 6 * HOUR_MS;

export type DueBuildScreenshot = { companyId: string; issueId: string; workProductId: string; url: string; reason: "missing" | "link_changed" | "new_work" | "stale" };

/** Why a build's screenshot is due, or null when it is fresh enough. Exported for tests. */
export function buildScreenshotDue(input: {
  now: Date;
  capturedAt: Date | null;
  linkUpdatedAt: Date;
  lastWorkAt: Date | null;
  lastAttemptAt: Date | null;
}): DueBuildScreenshot["reason"] | null {
  const now = input.now.getTime();
  if (input.lastAttemptAt && now - input.lastAttemptAt.getTime() < BUILD_SCREENSHOT_RETRY_MS
    && (!input.capturedAt || input.lastAttemptAt > input.capturedAt)
    && input.lastAttemptAt >= input.linkUpdatedAt) return null;
  if (!input.capturedAt) return "missing";
  const captured = input.capturedAt.getTime();
  if (input.linkUpdatedAt.getTime() > captured) return "link_changed";
  if (input.lastWorkAt && input.lastWorkAt.getTime() > captured && now - captured >= BUILD_SCREENSHOT_ACTIVITY_GAP_MS) return "new_work";
  if (now - captured >= BUILD_SCREENSHOT_MAX_AGE_MS) return "stale";
  return null;
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export type BuildActor = { type: "user"; userId: string } | { type: "agent"; agentId: string };

export function buildService(db: Db) {
  /** Task ids that are builds, as marked or found, minus the ones a person removed. */
  async function buildIssueIds(companyId: string): Promise<Map<string, Build["source"]>> {
    const [marks, prototypes] = await Promise.all([
      db.select({ issueId: issueBuilds.issueId, state: issueBuilds.state }).from(issueBuilds).where(eq(issueBuilds.companyId, companyId)),
      db.selectDistinct({ issueId: issueWorkProducts.issueId }).from(issueWorkProducts)
        .where(and(eq(issueWorkProducts.companyId, companyId), isPrototypeDeliverable)),
    ]);
    const result = new Map<string, Build["source"]>();
    for (const row of prototypes) result.set(row.issueId, "prototype");
    for (const row of marks) {
      if (row.state === "build") result.set(row.issueId, "marked");
      else result.delete(row.issueId);
    }
    return result;
  }

  async function list(companyId: string, rawQuery: Partial<BuildsQuery> = {}): Promise<Build[]> {
    const query = buildsQuerySchema.parse(rawQuery);
    const sources = await buildIssueIds(companyId);
    if (sources.size === 0) return [];

    let projectIds: string[] | null = query.projectId ? [query.projectId] : null;
    if (query.organisationId) {
      const linked = await db
        .selectDistinct({ projectId: pipelineCaseProjectLinks.projectId })
        .from(pipelineCaseProjectLinks)
        .innerJoin(pipelineCases, and(eq(pipelineCases.id, pipelineCaseProjectLinks.caseId), eq(pipelineCases.companyId, companyId)))
        .where(and(eq(pipelineCaseProjectLinks.companyId, companyId), eq(pipelineCases.organisationId, query.organisationId)));
      const ids = linked.map((row) => row.projectId);
      projectIds = projectIds ? projectIds.filter((id) => ids.includes(id)) : ids;
    }
    if (projectIds && projectIds.length === 0) return [];

    const rows = await db
      .select({
        id: issues.id,
        identifier: issues.identifier,
        title: issues.title,
        status: issues.status,
        updatedAt: issues.updatedAt,
        projectId: projects.id,
        projectName: projects.name,
        agentId: agents.id,
        agentName: agents.name,
        userId: authUsers.id,
        userName: authUsers.name,
      })
      .from(issues)
      .leftJoin(projects, and(eq(projects.id, issues.projectId), eq(projects.companyId, issues.companyId)))
      .leftJoin(agents, and(eq(agents.id, issues.assigneeAgentId), eq(agents.companyId, issues.companyId)))
      .leftJoin(authUsers, eq(authUsers.id, issues.assigneeUserId))
      .where(and(
        eq(issues.companyId, companyId),
        inArray(issues.id, [...sources.keys()]),
        isNull(issues.hiddenAt),
        projectIds ? inArray(issues.projectId, projectIds) : undefined,
      ))
      .orderBy(desc(issues.updatedAt));
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);

    const [children, products] = await Promise.all([
      db
        .select({
          parentId: issues.parentId,
          total: sql<number>`count(*)::int`,
          open: sql<number>`(count(*) filter (where ${issues.status} not in ('done', 'cancelled')))::int`,
        })
        .from(issues)
        .where(and(eq(issues.companyId, companyId), inArray(issues.parentId, ids), isNull(issues.hiddenAt)))
        .groupBy(issues.parentId),
      db
        .select({
          issueId: issueWorkProducts.issueId,
          type: issueWorkProducts.type,
          kind: sql<string | null>`${issueWorkProducts.metadata}->>'kind'`,
          title: issueWorkProducts.title,
          url: issueWorkProducts.url,
          contentType: sql<string | null>`${issueWorkProducts.metadata}->>'contentType'`,
          attachmentId: sql<string | null>`${issueWorkProducts.metadata}->>'attachmentId'`,
          screenshotAttachmentId: sql<string | null>`${issueWorkProducts.metadata}->'screenshot'->>'attachmentId'`,
          screenshotCapturedAt: sql<string | null>`${issueWorkProducts.metadata}->'screenshot'->>'capturedAt'`,
          createdAt: issueWorkProducts.createdAt,
        })
        .from(issueWorkProducts)
        .where(and(eq(issueWorkProducts.companyId, companyId), inArray(issueWorkProducts.issueId, ids)))
        .orderBy(desc(issueWorkProducts.createdAt)),
    ]);
    const tasksById = new Map(children.map((row) => [row.parentId, { total: Number(row.total), open: Number(row.open) }]));
    const productsById = new Map<string, typeof products>();
    for (const row of products) {
      const list = productsById.get(row.issueId) ?? [];
      list.push(row);
      productsById.set(row.issueId, list);
    }

    return rows.map((row): Build => {
      const own = productsById.get(row.id) ?? [];
      const live = own.find(isLiveLink)
        ?? own.find((item) => item.url && item.type === "pull_request")
        ?? null;
      return {
        issue: { id: row.id, identifier: row.identifier, title: row.title, status: row.status },
        previewImagePath: previewImagePath(own),
        project: row.projectId && row.projectName ? { id: row.projectId, name: row.projectName } : null,
        url: live?.url ?? null,
        urlLabel: live ? (live.type === "pull_request" ? "Pull request" : "Live link") : null,
        source: sources.get(row.id) ?? "marked",
        owner: row.agentId && row.agentName
          ? { type: "agent", id: row.agentId, name: row.agentName }
          : row.userId ? { type: "user", id: row.userId, name: row.userName || "A person" } : null,
        tasks: tasksById.get(row.id) ?? { total: 0, open: 0 },
        workProductCount: own.length,
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  /** Mark a task as a build, or take it off the builds list. Returns whether it changed. */
  async function setBuild(companyId: string, issueId: string, build: boolean, actor: BuildActor) {
    const [issue] = await db
      .select({ id: issues.id })
      .from(issues)
      .where(and(eq(issues.companyId, companyId), eq(issues.id, issueId)));
    if (!issue) throw notFound("Task not found");
    const before = (await buildIssueIds(companyId)).has(issueId);
    if (before === build) return { changed: false };
    const now = new Date();
    const values = {
      companyId,
      issueId,
      state: build ? "build" : "not_build",
      source: actor.type === "agent" ? "agent" : "person",
      createdByUserId: actor.type === "user" ? actor.userId : null,
      createdByAgentId: actor.type === "agent" ? actor.agentId : null,
      updatedAt: now,
    };
    await db
      .insert(issueBuilds)
      .values(values)
      .onConflictDoUpdate({ target: [issueBuilds.companyId, issueBuilds.issueId], set: values });
    return { changed: true };
  }

  /**
   * Builds whose screenshot needs taking, across every company: no screenshot
   * yet, a new link (a redeploy), new work on the build or its subtasks since
   * the last one, or a week old. A failed capture waits before it is retried.
   */
  async function dueScreenshots(input: { now?: Date; limit?: number } = {}): Promise<DueBuildScreenshot[]> {
    const now = input.now ?? new Date();
    const isBuild = sql`(
      exists (select 1 from issue_builds b where b.company_id = ${issues.companyId} and b.issue_id = ${issues.id} and b.state = 'build')
      or (
        exists (select 1 from issue_work_products p where p.company_id = ${issues.companyId} and p.issue_id = ${issues.id}
          and p.type = 'deliverable' and p.metadata->>'kind' = 'prototype')
        and not exists (select 1 from issue_builds b where b.company_id = ${issues.companyId} and b.issue_id = ${issues.id} and b.state = 'not_build')
      )
    )`;
    const rows = await db
      .select({
        companyId: issueWorkProducts.companyId,
        issueId: issueWorkProducts.issueId,
        workProductId: issueWorkProducts.id,
        type: issueWorkProducts.type,
        kind: sql<string | null>`${issueWorkProducts.metadata}->>'kind'`,
        url: issueWorkProducts.url,
        linkUpdatedAt: issueWorkProducts.updatedAt,
        capturedAt: sql<string | null>`${issueWorkProducts.metadata}->'screenshot'->>'capturedAt'`,
        lastAttemptAt: sql<string | null>`${issueWorkProducts.metadata}->'screenshotAttempt'->>'at'`,
        lastWorkAt: sql<string | null>`greatest(${issues.updatedAt}, (select max(c.updated_at) from issues c where c.company_id = ${issues.companyId} and c.parent_id = ${issues.id} and c.hidden_at is null))::text`,
      })
      .from(issueWorkProducts)
      .innerJoin(issues, and(eq(issues.id, issueWorkProducts.issueId), eq(issues.companyId, issueWorkProducts.companyId)))
      .where(and(
        isNull(issues.hiddenAt),
        sql`${issues.status} <> 'cancelled'`,
        sql`${issueWorkProducts.url} is not null`,
        sql`(${issueWorkProducts.type} = 'preview_url' or (${issueWorkProducts.type} = 'deliverable' and ${issueWorkProducts.metadata}->>'kind' = 'prototype'))`,
        isBuild,
      ))
      .orderBy(desc(issueWorkProducts.createdAt));
    const seen = new Set<string>();
    const due: DueBuildScreenshot[] = [];
    for (const row of rows) {
      // Only the build's current live link, the same one its card opens.
      if (seen.has(row.issueId) || !isLiveLink(row)) continue;
      seen.add(row.issueId);
      const reason = buildScreenshotDue({
        now,
        capturedAt: parseDate(row.capturedAt),
        linkUpdatedAt: row.linkUpdatedAt,
        lastWorkAt: parseDate(row.lastWorkAt),
        lastAttemptAt: parseDate(row.lastAttemptAt),
      });
      if (reason) due.push({ companyId: row.companyId, issueId: row.issueId, workProductId: row.workProductId, url: row.url!, reason });
    }
    const order = { missing: 0, link_changed: 1, new_work: 2, stale: 3 } as const;
    return due.sort((a, b) => order[a.reason] - order[b.reason]).slice(0, input.limit ?? 2);
  }

  /** Note a capture that failed, so the sweep waits before trying that link again. */
  async function noteScreenshotAttempt(companyId: string, workProductId: string, now = new Date()) {
    await db
      .update(issueWorkProducts)
      .set({ metadata: sql`coalesce(${issueWorkProducts.metadata}, '{}'::jsonb) || ${JSON.stringify({ screenshotAttempt: { at: now.toISOString() } })}::jsonb` })
      .where(and(eq(issueWorkProducts.id, workProductId), eq(issueWorkProducts.companyId, companyId)));
  }

  /**
   * The scheduler's sweep: take the due builds' screenshots, one browser at a
   * time, so each card shows the build as it is now without anyone asking.
   */
  async function refreshDueScreenshots(deps: {
    capture: (url: string) => Promise<Buffer | null>;
    save: (companyId: string, workProductId: string, image: Buffer) => Promise<void>;
    now?: Date;
    limit?: number;
  }): Promise<{ captured: number; failed: number }> {
    const due = await dueScreenshots({ now: deps.now, limit: deps.limit });
    let captured = 0;
    let failed = 0;
    for (const item of due) {
      const image = await deps.capture(item.url).catch(() => null);
      if (image) {
        await deps.save(item.companyId, item.workProductId, image);
        captured += 1;
      } else {
        await noteScreenshotAttempt(item.companyId, item.workProductId, deps.now);
        failed += 1;
      }
    }
    return { captured, failed };
  }

  return { list, setBuild, dueScreenshots, refreshDueScreenshots };
}

export type BuildService = ReturnType<typeof buildService>;
