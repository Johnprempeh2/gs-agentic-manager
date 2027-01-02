import { Router, type Request } from "express";
import multer from "multer";
import sharp from "sharp";
import { and, eq } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { heartbeatRuns, issueWorkProducts } from "@greatstone/db";
import {
  createDeliverableCommentSchema,
  createDeliverableSchema,
  deliverablesQuerySchema,
  HTML_ATTACHMENT_CSP,
  markDeliverableSchema,
  moveDeliverableSchema,
  buildsQuerySchema,
  prototypesQuerySchema,
  setIssueBuildSchema,
  setPrototypeStatusSchema,
  setPrototypeVisibilitySchema,
  updateDeliverableCommentSchema,
  updateDeliverableSchema,
  type CreateDeliverableComment,
  type DeliverableCommentsResponse,
  type MarkDeliverable,
  type MoveDeliverable,
  type SendDeliverableCommentsResponse,
  type UpdateDeliverable,
  type UpdateDeliverableComment,
  type Deliverable,
  type SetPrototypeVisibility,
  type SetPrototypeVisibilityResponse,
} from "@greatstone/shared";
import { validate } from "../middleware/validate.js";
import { logger } from "../middleware/logger.js";
import { forbidden, notFound, unprocessable } from "../errors.js";
import { accessService, issueService, logActivity } from "../services/index.js";
import { heartbeatService } from "../services/heartbeat.js";
import { buildDeliverableCommentsBody, deliverableCommentService } from "../services/deliverable-comments.js";
import { injectDeliverableReviewScript } from "../services/deliverable-review-script.js";
import { deliverableService } from "../services/deliverables.js";
import { captureSiteScreenshot, enqueueScreenshot, type SiteScreenshotter } from "../services/deliverable-links.js";
import type { StorageService } from "../storage/types.js";
import { prototypeService, type PortalPrototypesPush } from "../services/prototypes.js";
import { buildService } from "../services/builds.js";
import type { WebsiteBridgeActor } from "../services/website/data-bridge-client.js";
import { assertBoard, assertCompanyAccess, getAccessibleResource, getActorInfo, projectViewerUserId, requestCanSeeProject } from "./authz.js";

// Deliverables (GRE-388). Agents register a finished document on an issue they
// may change; board users list, preview and promote existing artifacts.

function titleFromFilename(filename: string | null) {
  const base = (filename ?? "").replace(/\.[a-z0-9]{1,8}$/i, "").replace(/[_-]+/g, " ").trim();
  return base || "Deliverable";
}

type Heartbeat = ReturnType<typeof heartbeatService>;

export function deliverableRoutes(
  db: Db,
  storage?: StorageService,
  opts: {
    heartbeat?: Pick<Heartbeat, "wakeup">;
    /** Takes the screenshot of a link deliverable's site; tests pass a fake. */
    screenshot?: SiteScreenshotter;
    /** Public origin of the app, for absolute deliverable links. Defaults to the request's own origin. */
    publicBaseUrl?: string;
    /** Test seam: sends a prototype list to a site. */
    prototypePush?: PortalPrototypesPush;
  } = {},
) {
  const router = Router();
  const svc = deliverableService(db, storage);
  const comments = deliverableCommentService(db);
  let heartbeat = opts.heartbeat ?? null;
  const wakeup: Heartbeat["wakeup"] = (...args) => (heartbeat ??= heartbeatService(db)).wakeup(...args);
  const issuesSvc = issueService(db);
  const access = accessService(db);
  const screenshot = opts.screenshot ?? captureSiteScreenshot;
  const prototypes = prototypeService(db, storage, { push: opts.prototypePush });
  const builds = buildService(db);
  const screenshotUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } });

  function bridgeActor(req: Request): WebsiteBridgeActor {
    const info = getActorInfo(req);
    return info.actorType === "agent"
      ? { type: "agent", id: info.agentId ?? info.actorId, runId: info.runId ?? null }
      : { type: "user", id: info.actorId };
  }

  /** A shared prototype's portal follows a move or a new version at once; a failure is logged, never thrown. */
  function resyncPrototype(req: Request, companyId: string, deliverable: { kind: string; issue: { id: string }; key: string }) {
    if (deliverable.kind !== "prototype") return;
    void prototypes.resyncIfShared(companyId, deliverable.issue.id, deliverable.key, bridgeActor(req))
      .then((sync) => { if (sync?.error) logger.warn({ error: sync.error }, "prototype portal resync failed"); })
      .catch((err) => logger.warn({ err }, "prototype portal resync failed"));
  }

  /** Absolute link to the deliverable in the app, so an agent can hand it straight to John. */
  function withAppUrl<T extends Deliverable>(req: Request, deliverable: T): T {
    const base = (opts.publicBaseUrl?.trim() || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
    return { ...deliverable, appUrl: `${base}${deliverable.appPath}` };
  }

  /** Take the site's screenshot (one browser at a time) and store it; false when no browser is available. */
  async function refreshScreenshot(companyId: string, deliverable: { id: string; url: string | null }) {
    if (!deliverable.url) return false;
    const url = deliverable.url;
    const image = await enqueueScreenshot(() => screenshot(url));
    if (!image) return false;
    await svc.saveScreenshot(companyId, deliverable.id, image);
    return true;
  }

  /** Board users, or agents that may change the deliverable's task. */
  async function assertMayEditDeliverable(req: Request, issueId: string) {
    if (req.actor.type !== "agent") {
      assertBoard(req);
      return;
    }
    const issue = await issuesSvc.getById(issueId);
    if (!issue) throw notFound("Issue not found");
    await assertAgentMayChangeIssue(req, issue);
  }

  async function assertAgentMayChangeIssue(
    req: Request,
    issue: {
      id: string;
      companyId: string;
      projectId: string | null;
      parentId: string | null;
      assigneeAgentId: string | null;
      assigneeUserId: string | null;
      status: string;
    },
  ) {
    if (req.actor.type !== "agent") return;
    const decision = await access.decide({
      actor: req.actor,
      action: "issue:mutate",
      resource: {
        type: "issue",
        companyId: issue.companyId,
        issueId: issue.id,
        projectId: issue.projectId,
        parentIssueId: issue.parentId,
        assigneeAgentId: issue.assigneeAgentId,
        assigneeUserId: issue.assigneeUserId,
        status: issue.status,
      },
      scope: {
        issueId: issue.id,
        projectId: issue.projectId,
        parentIssueId: issue.parentId,
        assigneeAgentId: issue.assigneeAgentId,
        assigneeUserId: issue.assigneeUserId,
      },
    });
    if (!decision.allowed) throw forbidden("This agent cannot add deliverables to this issue");
  }

  /**
   * A deliverable belongs to a project (John, 20 Dec). A task with no project
   * takes its nearest ancestor's, through the normal issue update, so the
   * deliverable is filed with the rest of that project's work. With no
   * ancestor project it stays "Not in a project" for a person to file.
   */
  async function adoptAncestorProject<T extends { id: string; companyId: string; projectId: string | null; parentId: string | null; identifier?: string | null }>(
    req: Request,
    issue: T,
  ): Promise<T> {
    if (issue.projectId || !issue.parentId) return issue;
    const projectId = await svc.ancestorProjectId(issue.companyId, issue.parentId);
    if (!projectId) return issue;
    try {
      const updated = await issuesSvc.update(issue.id, { projectId, companyGuard: issue.companyId });
      if (!updated) return issue;
      const actor = getActorInfo(req);
      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.updated",
        entityType: "issue",
        entityId: issue.id,
        details: {
          projectId,
          identifier: issue.identifier ?? null,
          source: "deliverable_project_inherited",
          changes: { projectId: { from: null, to: projectId } },
        },
      });
      return { ...issue, projectId };
    } catch (err) {
      // The deliverable still registers; it shows as "Not in a project".
      logger.warn({ err, issueId: issue.id, projectId }, "deliverable project inheritance failed");
      return issue;
    }
  }

  async function logRegistered(
    req: Request,
    deliverable: { id: string; companyId: string; issue: { id: string }; key: string; version: number },
    action: "issue.deliverable_registered" | "issue.deliverable_marked",
  ) {
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId: deliverable.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      agentApiKeyId: actor.agentApiKeyId,
      action,
      entityType: "issue",
      entityId: deliverable.issue.id,
      details: { workProductId: deliverable.id, key: deliverable.key, version: deliverable.version },
    });
  }

  /** A deliverable in a restricted project this person is not on answers like a missing one. */
  async function visibleDetail(req: Request, companyId: string, id: string) {
    const detail = await svc.getDetail(companyId, id);
    if (!detail || !(await requestCanSeeProject(req, companyId, detail.project?.id))) return null;
    return detail;
  }

  /** Drop items in restricted projects this person is not on. */
  async function visibleItems<T extends { project: { id: string } | null }>(req: Request, companyId: string, items: T[]) {
    if (projectViewerUserId(req, companyId) === null) return items;
    const keep = await Promise.all(items.map((item) => requestCanSeeProject(req, companyId, item.project?.id)));
    return items.filter((_, index) => keep[index]);
  }

  router.get("/companies/:companyId/deliverables", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const result = await svc.list(companyId, deliverablesQuerySchema.parse(req.query), {
      projectViewerUserId: projectViewerUserId(req, companyId),
    });
    res.json({ ...result, deliverables: result.deliverables.map((item) => withAppUrl(req, item)) });
  });

  router.get("/companies/:companyId/deliverables/:id", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const detail = await visibleDetail(req, companyId, req.params.id as string);
    if (!detail) throw notFound("Deliverable not found");
    res.json(withAppUrl(req, detail));
  });

  router.patch("/companies/:companyId/deliverables/:id", validate(updateDeliverableSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const current = await visibleDetail(req, companyId, req.params.id as string);
    if (!current) throw notFound("Deliverable not found");
    await assertMayEditDeliverable(req, current.issue.id);
    const patch = req.body as UpdateDeliverable;
    const updated = await svc.update(companyId, current.id, patch);
    if (!updated) throw notFound("Deliverable not found");
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      agentApiKeyId: actor.agentApiKeyId,
      action: "issue.deliverable_updated",
      entityType: "issue",
      entityId: current.issue.id,
      details: { workProductId: current.id, key: current.key, ...patch },
    });
    res.json(withAppUrl(req, updated));
  });

  // Move a deliverable to another project (Ben, 10 Nov). People only: an
  // agent filing work under the wrong project is the problem this fixes, so
  // agents may not do it. Recorded in the activity log with where it came from.
  router.post("/companies/:companyId/deliverables/:id/move", validate(moveDeliverableSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (req.actor.type === "agent") throw forbidden("Only a person can move a deliverable to another project");
    assertBoard(req);
    const current = await visibleDetail(req, companyId, req.params.id as string);
    if (!current) throw notFound("Deliverable not found");
    const { projectId } = req.body as MoveDeliverable;
    const actor = getActorInfo(req);
    const moved = await svc.moveToProject(companyId, current.id, { projectId, userId: actor.actorId });
    if (moved) {
      await logActivity(db, {
        companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.deliverable_moved",
        entityType: "issue",
        entityId: current.issue.id,
        details: {
          workProductId: current.id,
          key: current.key,
          title: current.title,
          fromProjectId: moved.from?.id ?? null,
          fromProjectName: moved.from?.name ?? null,
          toProjectId: moved.to.id,
          toProjectName: moved.to.name,
        },
      });
    }
    const updated = await svc.getDetail(companyId, current.id);
    if (!updated) throw notFound("Deliverable not found");
    if (moved) resyncPrototype(req, companyId, updated);
    res.json(withAppUrl(req, updated));
  });

  // Upload a screenshot by hand, for a site the browser cannot reach (password protected, or no browser here).
  router.post("/companies/:companyId/deliverables/:id/screenshot/upload", screenshotUpload.single("file"), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const current = await visibleDetail(req, companyId, req.params.id as string);
    if (!current) throw notFound("Deliverable not found");
    await assertMayEditDeliverable(req, current.issue.id);
    if (!current.external) throw unprocessable("Only link deliverables have a site screenshot");
    const file = (req as Request & { file?: { buffer: Buffer } }).file;
    if (!file) throw unprocessable("Send the image as the form field \"file\"");
    let image: Buffer;
    try {
      image = await sharp(file.buffer).resize(1280, 720, { fit: "cover", position: "top" }).jpeg({ quality: 70 }).toBuffer();
    } catch {
      throw unprocessable("That file is not a PNG, JPEG or WebP image");
    }
    await svc.saveScreenshot(companyId, current.id, image);
    resyncPrototype(req, companyId, current);
    res.json(withAppUrl(req, (await svc.getDetail(companyId, current.id)) ?? current));
  });

  router.post("/companies/:companyId/deliverables/:id/screenshot", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const current = await visibleDetail(req, companyId, req.params.id as string);
    if (!current) throw notFound("Deliverable not found");
    await assertMayEditDeliverable(req, current.issue.id);
    if (!current.external) throw unprocessable("Only link deliverables have a site screenshot");
    const captured = await refreshScreenshot(companyId, current);
    const deliverable = (await svc.getDetail(companyId, current.id)) ?? current;
    res.json({ deliverable: withAppUrl(req, deliverable), captured });
  });

  router.post("/companies/:companyId/deliverables/:id/opened", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await svc.markOpened(companyId, req.params.id as string))) throw notFound("Deliverable not found");
    res.json({ ok: true });
  });

  router.post("/issues/:id/deliverables", validate(createDeliverableSchema), async (req, res) => {
    const accessible = await getAccessibleResource(req, res, issuesSvc.getById(req.params.id as string), "Issue not found");
    if (!accessible) return;
    await assertAgentMayChangeIssue(req, accessible);
    const { attachmentId, url, ...fields } = req.body as import("@greatstone/shared").CreateDeliverable;
    const attachment = attachmentId ? await svc.getAttachment(accessible.companyId, attachmentId) : null;
    if (attachmentId && (!attachment || attachment.issueId !== accessible.id)) {
      throw unprocessable("attachmentId must be an attachment on this issue. Upload it first with POST /api/companies/{companyId}/issues/{issueId}/attachments.");
    }
    const issue = await adoptAncestorProject(req, accessible);
    const actor = getActorInfo(req);
    // Only an agent's own run counts as the creating run.
    const runId = actor.actorType === "agent" && actor.runId && actor.agentId
      ? await db
        .select({ id: heartbeatRuns.id })
        .from(heartbeatRuns)
        .where(and(eq(heartbeatRuns.id, actor.runId), eq(heartbeatRuns.agentId, actor.agentId)))
        .then((rows) => rows[0]?.id ?? null)
      : null;
    const deliverable = await svc.register({
      issue,
      attachment,
      url: attachment ? null : url,
      fields,
      createdByAgentId: actor.agentId,
      createdByRunId: runId,
    });
    await logRegistered(req, deliverable, "issue.deliverable_registered");
    if (deliverable.external) {
      // The card shows a placeholder until the screenshot lands. A shared
      // prototype's portal is pushed once its new version has its picture.
      void refreshScreenshot(issue.companyId, deliverable)
        .catch((err) => {
          logger.warn({ err, deliverableId: deliverable.id }, "deliverable screenshot failed");
        })
        .finally(() => resyncPrototype(req, issue.companyId, deliverable));
    }
    res.status(201).json(withAppUrl(req, deliverable));
  });

  router.post("/companies/:companyId/deliverables/mark", validate(markDeliverableSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    assertBoard(req);
    const body = req.body as MarkDeliverable;
    const [source, sourceId] = body.artifactId.split(":") as ["attachment" | "work_product", string];
    let attachmentId = sourceId;
    let sourceTitle: string | null = null;
    let sourceSummary: string | null = null;
    if (source === "work_product") {
      const product = await db
        .select({ metadata: issueWorkProducts.metadata, title: issueWorkProducts.title, summary: issueWorkProducts.summary })
        .from(issueWorkProducts)
        .where(and(
          eq(issueWorkProducts.id, sourceId),
          eq(issueWorkProducts.companyId, companyId),
          eq(issueWorkProducts.type, "artifact"),
        ))
        .then((rows) => rows[0] ?? null);
      const productAttachmentId = product?.metadata?.attachmentId;
      if (!product || typeof productAttachmentId !== "string") {
        throw unprocessable("Only artifacts with a stored file can become deliverables");
      }
      attachmentId = productAttachmentId;
      sourceTitle = product.title;
      sourceSummary = product.summary ?? null;
    }
    const attachment = await svc.getAttachment(companyId, attachmentId);
    if (!attachment) throw notFound("Artifact not found");
    const found = await issuesSvc.getById(attachment.issueId);
    if (!found || found.companyId !== companyId) throw notFound("Issue not found");
    // Marking the file a deliverable already shows is a no-op, not a new version.
    const existing = await svc.findLatestByAttachment(companyId, attachment.id);
    if (existing) {
      res.status(200).json(existing);
      return;
    }
    const issue = await adoptAncestorProject(req, found);
    const { artifactId: _artifactId, ...fields } = body;
    const deliverable = await svc.register({
      issue,
      attachment,
      fields: {
        ...fields,
        title: fields.title
          ?? sourceTitle
          ?? (await svc.readHtmlTitle(attachment))
          ?? titleFromFilename(attachment.originalFilename),
        summary: fields.summary ?? sourceSummary ?? undefined,
      },
      createdByAgentId: null,
      createdByRunId: null,
    });
    await logRegistered(req, deliverable, "issue.deliverable_marked");
    res.status(201).json(deliverable);
  });

  // Prototypes (John, 14 Nov). Registering is the link deliverable route
  // above with kind "prototype", always Internal. Only a person shows one to a
  // client, after a confirm that names the client; agents get 403.

  // Builds (John, 30 Nov): project or client, then build, then tasks.
  router.get("/companies/:companyId/builds", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json({ builds: await visibleItems(req, companyId, await builds.list(companyId, buildsQuerySchema.parse(req.query))) });
  });

  router.put("/companies/:companyId/builds/:issueId", validate(setIssueBuildSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    const issueId = req.params.issueId as string;
    assertCompanyAccess(req, companyId);
    const issue = await issuesSvc.getById(issueId);
    if (!issue || issue.companyId !== companyId) throw notFound("Task not found");
    await assertMayEditDeliverable(req, issue.id);
    const { build } = req.body as { build: boolean };
    const actor = getActorInfo(req);
    const result = await builds.setBuild(companyId, issue.id, build, req.actor.type === "agent"
      ? { type: "agent", agentId: actor.agentId ?? actor.actorId }
      : { type: "user", userId: actor.actorId });
    if (result.changed) {
      await logActivity(db, {
        companyId, actorType: actor.actorType, actorId: actor.actorId, agentId: actor.agentId, runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId, action: build ? "issue.build_marked" : "issue.build_unmarked",
        entityType: "issue", entityId: issue.id, details: { identifier: issue.identifier, title: issue.title },
      });
    }
    res.json({ build, changed: result.changed });
  });

  router.get("/companies/:companyId/prototypes", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const list = await visibleItems(req, companyId, await prototypes.list(companyId, prototypesQuerySchema.parse(req.query)));
    res.json({ prototypes: list.map((item) => withAppUrl(req, item)) });
  });

  router.get("/companies/:companyId/prototypes/:id", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const prototype = await prototypes.get(companyId, req.params.id as string);
    if (!(await requestCanSeeProject(req, companyId, prototype.project?.id))) throw notFound("Prototype not found");
    res.json(withAppUrl(req, prototype));
  });

  router.patch("/companies/:companyId/prototypes/:id/status", validate(setPrototypeStatusSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const current = await prototypes.get(companyId, req.params.id as string);
    await assertMayEditDeliverable(req, current.issue.id);
    const { status } = req.body as { status: "draft" | "in_review" | "retired" };
    const result = await prototypes.setStatus(companyId, current.id, status, bridgeActor(req));
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId, actorType: actor.actorType, actorId: actor.actorId, agentId: actor.agentId, runId: actor.runId,
      agentApiKeyId: actor.agentApiKeyId, action: "issue.prototype_status_set", entityType: "issue", entityId: current.issue.id,
      details: { workProductId: current.id, key: current.key, title: current.title, from: current.prototypeStatus, to: status,
        unsharedFrom: result.unshared ? current.client?.name ?? null : null },
    });
    res.json({ prototype: withAppUrl(req, result.prototype), portal: result.portal });
  });

  router.post("/companies/:companyId/prototypes/:id/visibility", validate(setPrototypeVisibilitySchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (req.actor.type === "agent") throw forbidden("Only a person can show a prototype to a client");
    assertBoard(req);
    const actor = getActorInfo(req);
    const body = req.body as SetPrototypeVisibility;
    const result = await prototypes.setVisibility(companyId, req.params.id as string, { ...body, userId: actor.actorId });
    if (result.changed) {
      await logActivity(db, {
        companyId, actorType: actor.actorType, actorId: actor.actorId, agentId: actor.agentId, runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: body.visible ? "issue.prototype_shared" : "issue.prototype_unshared",
        entityType: "issue", entityId: result.prototype.issue.id,
        details: { workProductId: result.prototype.id, key: result.prototype.key, title: result.prototype.title,
          url: result.prototype.url, organisationId: result.client.id, clientName: result.client.name,
          portalSites: result.portal.sites, portalError: result.portal.error },
      });
    }
    const response: SetPrototypeVisibilityResponse = { prototype: withAppUrl(req, result.prototype), portal: result.portal };
    res.json(response);
  });

  // Deliverable comments (GRE-982). Anyone who may read the deliverable sees
  // its sent comments; only board users write, and each sees only their own
  // drafts. Comments belong to one version, so a new version starts clean.

  async function getDeliverableOr404(req: Request) {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const detail = await visibleDetail(req, companyId, req.params.id as string);
    if (!detail) throw notFound("Deliverable not found");
    return detail;
  }

  function boardUserId(req: Request) {
    assertBoard(req);
    return getActorInfo(req).actorId;
  }

  router.get("/companies/:companyId/deliverables/:id/review-content", async (req, res) => {
    const detail = await getDeliverableOr404(req);
    const html = detail.attachmentId ? await svc.readDeliverableHtml(detail.companyId, detail.attachmentId) : null;
    if (html === null) throw unprocessable("Only HTML deliverables up to 5 MB can take comments on the page");
    // The same sandbox as the file opened on its own (issues.ts attachment
    // content), so review mode gives the document no more power.
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", HTML_ATTACHMENT_CSP);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.status(200).send(injectDeliverableReviewScript(html));
  });

  router.get("/companies/:companyId/deliverables/:id/comments", async (req, res) => {
    const detail = await getDeliverableOr404(req);
    const viewerUserId = req.actor.type === "board" ? getActorInfo(req).actorId : null;
    const body: DeliverableCommentsResponse = {
      comments: await comments.list(detail.companyId, detail.id, viewerUserId),
    };
    res.json(body);
  });

  router.post(
    "/companies/:companyId/deliverables/:id/comments",
    validate(createDeliverableCommentSchema),
    async (req, res) => {
      const detail = await getDeliverableOr404(req);
      const userId = boardUserId(req);
      const created = await comments.create({
        companyId: detail.companyId,
        deliverable: { id: detail.id, issueId: detail.issue.id },
        userId,
        fields: req.body as CreateDeliverableComment,
      });
      res.status(201).json(created);
    },
  );

  router.patch(
    "/companies/:companyId/deliverables/:id/comments/:commentId",
    validate(updateDeliverableCommentSchema),
    async (req, res) => {
      const detail = await getDeliverableOr404(req);
      const userId = boardUserId(req);
      const { body } = req.body as UpdateDeliverableComment;
      res.json(await comments.update(detail.companyId, detail.id, req.params.commentId as string, userId, body));
    },
  );

  router.delete("/companies/:companyId/deliverables/:id/comments/:commentId", async (req, res) => {
    const detail = await getDeliverableOr404(req);
    const userId = boardUserId(req);
    await comments.remove(detail.companyId, detail.id, req.params.commentId as string, userId);
    res.status(204).end();
  });

  router.post("/companies/:companyId/deliverables/:id/comments/send", async (req, res) => {
    const detail = await getDeliverableOr404(req);
    const userId = boardUserId(req);
    const issue = await issuesSvc.getById(detail.issue.id);
    if (!issue || issue.companyId !== detail.companyId) throw notFound("Issue not found");

    const claimed = await comments.claimDrafts(detail.companyId, detail.id, userId);
    const claimedIds = claimed.map((comment) => comment.id);
    let taskComment: Awaited<ReturnType<typeof issuesSvc.addComment>>;
    try {
      taskComment = await issuesSvc.addComment(
        issue.id,
        buildDeliverableCommentsBody({ deliverable: detail, comments: claimed }),
        { userId },
        { authorType: "user" },
      );
    } catch (error) {
      await comments.releaseClaim(claimedIds);
      throw error;
    }
    const sent = await comments.recordSentComment(claimedIds, taskComment.id);
    await logActivity(db, {
      companyId: issue.companyId,
      actorType: "user",
      actorId: userId,
      action: "issue.comment_added",
      entityType: "issue",
      entityId: issue.id,
      details: {
        commentId: taskComment.id,
        identifier: issue.identifier,
        source: "deliverable_comments",
        workProductId: detail.id,
        version: detail.version,
        noteCount: sent.length,
      },
    });

    const agentId = issue.assigneeAgentId ?? null;
    let woken = false;
    if (agentId) {
      // Like any board comment, notes on finished work reopen it so the agent
      // can revise (issues.ts implicit reopen).
      if (issue.status === "done" || issue.status === "cancelled") {
        const reopened = await issuesSvc.update(issue.id, { status: "todo" });
        if (reopened) {
          await logActivity(db, {
            companyId: issue.companyId,
            actorType: "user",
            actorId: userId,
            action: "issue.updated",
            entityType: "issue",
            entityId: issue.id,
            details: { status: "todo", reopened: true, reopenedFrom: issue.status, source: "deliverable_comments" },
          });
        }
      }
      try {
        await wakeup(agentId, {
          source: "automation",
          triggerDetail: "system",
          reason: "issue_commented",
          payload: { issueId: issue.id, commentId: taskComment.id, mutation: "comment" },
          idempotencyKey: `deliverable-comments:${taskComment.id}`,
          requestedByActorType: "user",
          requestedByActorId: userId,
          contextSnapshot: {
            issueId: issue.id,
            taskId: issue.id,
            commentId: taskComment.id,
            wakeCommentId: taskComment.id,
            source: "deliverables.comments",
            wakeReason: "issue_commented",
          },
        });
        woken = true;
      } catch (error) {
        // The notes are posted on the task; the response says the agent was
        // not woken, so the board can nudge it from the task.
        logger.warn({ err: error, issueId: issue.id, agentId }, "deliverable comments wake failed");
      }
    }

    const body: SendDeliverableCommentsResponse = { sent, commentId: taskComment.id, agentId, woken };
    res.status(201).json(body);
  });

  return router;
}
