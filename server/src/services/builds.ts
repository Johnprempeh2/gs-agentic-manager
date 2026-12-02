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

/**
 * The card's preview: the newest site screenshot of a deliverable on the
 * build's task, else the newest image saved on it. Rows come newest first.
 */
function previewImagePath(rows: { type: string; contentType: string | null; attachmentId: string | null; screenshotAttachmentId: string | null }[]): string | null {
  const shot = rows.find((row) => row.type === "deliverable" && row.screenshotAttachmentId && ATTACHMENT_ID.test(row.screenshotAttachmentId));
  if (shot) return `/api/attachments/${shot.screenshotAttachmentId}/content`;
  const image = rows.find((row) => row.type === "artifact" && row.attachmentId && ATTACHMENT_ID.test(row.attachmentId)
    && PREVIEW_IMAGE_TYPES.has((row.contentType ?? "").toLowerCase()));
  return image ? `/api/attachments/${image.attachmentId}/content` : null;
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
      const live = own.find((item) => item.url && (item.type === "preview_url" || (item.type === "deliverable" && item.kind === "prototype")))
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

  return { list, setBuild };
}

export type BuildService = ReturnType<typeof buildService>;
