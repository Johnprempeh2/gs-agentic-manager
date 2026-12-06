import { Router, type Request, type Response } from "express";
import multer from "multer";
import { Ajv2020 } from "ajv/dist/2020.js";
import publicImport from "../services/website/public-import-v1.json" with { type: "json" };
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@greatstone/db";
import { assets, companyMemberships, principalPermissionGrants, websiteEntry, websitePage, websiteProperties, websiteRelease } from "@greatstone/db";
import {
  WEBSITE_MODULE_API_ROUTES,
  PUBLIC_NETLIFY_SITE_ID,
  type WebsiteProductionStatus,
  type WebsiteStagingRelease,
  websiteCollectionDefinition,
  websiteCollectionFieldSchema,
  WEBSITE_SITEMAP_API_ROUTES,
  createWebsiteSitemapOptionSchema,
  importWebsiteSitemapOptionSchema,
  sitemapTreeFromImport,
  updateWebsiteSitemapOptionSchema,
  websiteSitemapTreeSchema,
  createWebsiteChangeRequestSchema,
  createWebsiteEntrySchema,
  createWebsitePageSchema,
  createWebsiteSiteSchema,
  checkWebsiteEditorOrigin,
  parseWebsiteEditorOrigin,
  restoreWebsiteRevisionSchema,
  saveWebsiteContentSchema,
  sendBackWebsiteContentSchema,
  approveWebsiteReviewSchema,
  updateWebsiteEntrySchema,
  updateWebsitePageSchema,
  updateWebsiteSiteSchema,
  websiteReleaseActionSchema,
  websiteRedirectInputSchema,
  saveWebsiteRedirectSchema,
  renameWebsiteMediaSchema,
  WEBSITE_CHANGE_IMAGE_MAX_BYTES,
  WEBSITE_CHANGE_MAX_ATTACHMENTS,
  type PermissionKey,
  type WebsiteAccess,
  type WebsiteChangeImage,
  type WebsiteReviewApproveResult,
  type WebsiteSaveResult,
} from "@greatstone/shared";
import { HttpError, conflict, unprocessable } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { accessService, logActivity } from "../services/index.js";
import { requireEntitlement } from "../services/entitlements.js";
import {
  toWebsiteEntry,
  toWebsitePage,
  toWebsiteSite,
  websiteModuleService,
  type PageRow,
  type SiteRow,
  type WebsiteActor,
} from "../services/website/module.js";
import {
  toWebsiteRelease,
  websitePublishService,
  type WebsitePerson,
  type WebsitePublishOptions,
} from "../services/website/publish.js";
import {
  isWebsiteChangeRequestFor,
  sniffWebsiteChangeImage,
  websiteChangeRequestService,
} from "../services/website/change-request.js";
import { issueService } from "../services/issues.js";
import type { StorageService } from "../storage/types.js";
import type { WebsiteConnectionChecker } from "../services/website/connect-check.js";
import type { IssueAssignmentWakeupDeps } from "../services/issue-assignment-wakeup.js";
import { WEBSITE_MESSAGES, type WebsiteMessageKey } from "../services/website/messages.js";
import { websitePublishApprovals } from "../services/website/publish-approval.js";
import { websiteHomeService } from "../services/website/home.js";
import { websiteStyleService } from "../services/website/style.js";
import { websiteEnquiryService, type WebsiteEnquiryCopy, type WebsiteEnquiryReader } from "../services/website/enquiries.js";
import { websiteEnquiryPipedriveCopy } from "../services/website/enquiry-pipedrive.js";
import { toWebsiteSitemapOption, websiteSitemapService } from "../services/website/sitemap.js";
import { assertBoard, assertCompanyAccess, getActorInfo } from "./authz.js";
import { HTML_ATTACHMENT_CSP, WEBSITE_CHROME_COLLECTION, type LiveDesignView } from "@greatstone/shared";
import {
  LiveDesignConflict,
  liveDesignPreviewOps,
  openLiveDesignFor,
  restoreLiveDesign,
  startLiveDesign,
  viewLiveDesign,
} from "../services/live-design.js";
import { pickLiveDesigner, wakeLiveDesignAgent } from "../services/live-design-agents.js";
import { injectImpeccableLive } from "../services/impeccable-helper.js";
import { islandsForAgents, loadCompanyIslandManifest, withIslandPlaceholders } from "../services/website/islands.js";
import { siteAssetOrigin, websitePageDraft, websitePageFrame, websitePageSource } from "../services/website/live-page.js";
import { parseWebsiteMediaFileName, signWebsiteMediaLink, verifyWebsiteMediaLink } from "../services/website/media-file.js";
import { resolveAgentJwtSecret } from "../agent-jwt-secret.js";
import { importHtmlRelease, loadWebsiteChrome, type HtmlReleaseImport } from "../services/website/chrome.js";
import { websiteTeamAgent } from "../services/website/pending-alert.js";
import { websiteRedirectService } from "../services/website/redirects.js";
import { websiteMediaUses } from "../services/website/media-manage.js";
import { cachedDeployChanges, loadDeployChanges, WEBSITE_PROJECT_ID, WEBSITE_REPO } from "../services/website/deploy-changes.js";
import { deploySigningKey, productionClient, rawPublicKey, signDeployTicket } from "../services/website/production-deploy.js";
import { deployRefusal } from "../services/website/deploy-readiness.js";
import { createGitRemoteAuthProvider, GIT_CREDENTIAL_TOKEN_ENV_KEY } from "../services/git-credentials.js";
import { secretService } from "../services/secrets.js";
import { logger } from "../middleware/logger.js";

type WebsitePermission = Extract<PermissionKey, "website:view" | "website:edit" | "website:publish">;

const NOT_FOUND = "Not found";

/** What the caller is refused, in the copy's words (GRE-2107 section 13). */
const REFUSAL: Record<WebsitePermission, WebsiteMessageKey> = {
  "website:view": "perm.view_none",
  "website:edit": "perm.edit_none",
  "website:publish": "perm.publish_none",
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const unitInterval = z.number().min(0).max(1);
/** A website `media` entry's content. `width` and `height` are kept when an import stored them. */
const htmlDocSchema = z.object({ html: z.string().max(500_000).default(""), css: z.string().max(500_000).default("") });
/** A schema 2 release file from greatstone-website's export (GRE-3778); only what the import uses. */
const htmlReleaseImportSchema = z.object({
  schema: z.literal(2),
  stylesheet: z.string().max(1_500_000),
  chrome: z.object({ header: htmlDocSchema.optional(), nav: htmlDocSchema.optional(), footer: htmlDocSchema.optional() }),
  pages: z.array(z.object({
    slug: z.string().regex(/^\/[a-z0-9\-/]*$/),
    title: z.string().min(1).max(300),
    html: z.string().min(1).max(1_500_000),
    css: z.string().max(500_000).default(""),
    seo: z.record(z.string(), z.unknown()).optional(),
    /** The export writes null for a page in no menu; the import stores it as "none". */
    menu: z.enum(["header", "footer", "none"]).nullable().optional(),
    menuOrder: z.number().int().nullable().optional(),
    navOrder: z.number().int().nullable().optional(),
  })).min(1).max(500),
  /** Live path to sitemap path for pages the approved sitemap moves; each gets a draft 301 redirect. */
  paths: z.record(z.string().regex(/^\/[a-z0-9\-/]*$/), z.string().regex(/^\/[a-z0-9\-/]*$/)).default({}),
});

const mediaContentSchema = z
  .object({
    assetId: z.string().regex(UUID_RE, "must be an asset id"),
    alt: z.string().trim().min(1, "alt text is required"),
    caption: z.string().nullable().optional(),
    focalPoint: z.object({ x: unitInterval, y: unitInterval }).strict().optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  })
  .strict();

export interface WebsiteModuleRouteOptions {
  publish?: WebsitePublishOptions;
  /** Origins GSAM is served from (public URL, allowed hostnames). The editor frame may never be one of them (rule C1.1). */
  gsamOrigins?: readonly string[];
  /** Allow an `http://localhost` editor frame origin (development and sandboxes only). */
  allowLocalhostEditor?: boolean;
  /** Wakes the website agent when click to change gives it a task. */
  heartbeat?: IssueAssignmentWakeupDeps;
  /** The Netlify and `/_release` check when a site is connected (GRE-2137). Default: the real one. */
  checkConnection?: WebsiteConnectionChecker;
  /** The read-only admin bridge reader. Tests can supply a fake. */
  enquiryReader?: WebsiteEnquiryReader;
  /** Test seam for the Pipedrive copy; production uses the connected Pipedrive writer. */
  enquiryCopy?: WebsiteEnquiryCopy;
  /** Where images attached to Ask an agent go (GRE-2527). Without it the upload route answers 503. */
  storage?: StorageService;
  /** The key that signs the live frame's media links (GRE-4265). Default: the instance's run-token key. */
  mediaLinkSecret?: () => string | null;
  /** Test seam for Deploy: GitHub and Netlify for the public site. Default: the real ones with the site's tokens. */
  production?: (site: { companyId: string; netlifySiteId: string; netlifyTokenSecretId: string | null; blobsStoreName: string; id: string }) => Promise<ReturnType<typeof productionClient>>;
}

/** Every origin GSAM may be served from: its public URL, and each allowed hostname over https and http. */
export function gsamServedOrigins(publicBaseUrl: string | undefined, allowedHostnames: readonly string[]): string[] {
  const origins = new Set<string>();
  if (publicBaseUrl) {
    try {
      origins.add(new URL(publicBaseUrl).origin);
    } catch {
      // An unparsable public URL serves nothing.
    }
  }
  for (const hostname of allowedHostnames) {
    const host = hostname.trim();
    if (!host) continue;
    origins.add(`https://${host}`);
    origins.add(`http://${host}`);
  }
  return [...origins];
}

const EDITOR_ORIGIN_PROBLEMS = {
  invalid: "The editor address must be an https:// origin with no path, like https://editor.example.com.",
  "public-origin": "The editor address must be its own host, not the public site's address.",
  "gsam-origin": "The editor address cannot be an address GSAM is served from.",
} as const;

// Website module routes (GRE-2105, ADR GRE-1914 section 6). Order of checks on
// every route: company access, then the website permission, then a lookup by
// (company_id, id). A site, page or entry that is not in this company, or a
// site outside the caller's scoped grant, answers 404, never 403, so ids
// cannot be probed.
export function websiteModuleRoutes(db: Db, options: WebsiteModuleRouteOptions = {}) {
  const router = Router();
  const service = websiteModuleService(db, { checkConnection: options.checkConnection });
  const mediaLinkSecret = options.mediaLinkSecret ?? resolveAgentJwtSecret;
  const publish = websitePublishService(db, options.publish);
  const sitemap = websiteSitemapService(db);
  const redirects = websiteRedirectService(db, service);
  const changeRequests = websiteChangeRequestService(db, { heartbeat: options.heartbeat });
  const issues = issueService(db);
  const access = accessService(db);
  const collectionValidator = new Ajv2020({ allErrors: true });
  const fieldValidators = new Map<string, ReturnType<typeof collectionValidator.compile>>();

  /**
   * A `media` entry is not in the release schema: it points at an asset GSAM
   * already holds (ADR section 2: `{ assetId, alt, caption, focalPoint }`).
   * The asset must be in the same company, and alt text is required (GRE-2107 copy section 7).
   */
  async function assertMediaFields(companyId: string, content: unknown) {
    const parsed = mediaContentSchema.safeParse(content);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const where = first?.path.length ? `/${first.path.join("/")}` : "fields";
      throw unprocessable(`The media fields are incomplete: ${where} ${first?.message ?? "is invalid"}`, { code: "website_media_fields_invalid" });
    }
    const [asset] = await db
      .select({ id: assets.id })
      .from(assets)
      .where(and(eq(assets.id, parsed.data.assetId), eq(assets.companyId, companyId)));
    if (!asset) throw unprocessable("That asset is not in this company", { code: "website_media_asset_not_found" });
  }

  /** The entry's fields: `media` by its own check, every other collection by the release schema. */
  async function assertEntryFields(companyId: string, collection: string, content: unknown) {
    if (collection === "media") return assertMediaFields(companyId, content);
    // The shared header, nav, footer and stylesheet of HTML pages (release schema 2): html and css strings only.
    if (collection === WEBSITE_CHROME_COLLECTION) {
      if (!htmlDocSchema.strict().safeParse(content).success) {
        throw unprocessable("A shared part holds only html and css text", { code: "website_collection_fields_invalid" });
      }
      return;
    }
    assertCollectionFields(collection, content);
  }

  function assertCollectionFields(collection: string, content: unknown) {
    const definition = websiteCollectionDefinition(collection);
    if (!definition) throw unprocessable("This collection is not in the site's release schema", { code: "website_collection_unknown" });
    let check = fieldValidators.get(collection);
    if (!check) {
      check = collectionValidator.compile({ $defs: websiteCollectionFieldSchema.$defs, $ref: definition.ref });
      fieldValidators.set(collection, check);
    }
    if (!check(content)) {
      const first = check.errors?.[0];
      throw unprocessable(`The entry fields are incomplete: ${first?.instancePath || "fields"} ${first?.message || "is invalid"}`, { code: "website_collection_fields_invalid" });
    }
  }
  const publishApprovals = websitePublishApprovals(db);
  const home = websiteHomeService(db);
  const style = websiteStyleService();
  const enquiries = websiteEnquiryService(db, options.enquiryReader
    ? options.enquiryCopy ?? websiteEnquiryPipedriveCopy(db)
    : undefined);

  router.use(WEBSITE_MODULE_API_ROUTES.sites, requireEntitlement(db, "enableWebsiteView"));
  router.use(WEBSITE_MODULE_API_ROUTES.tokenSecrets, requireEntitlement(db, "enableWebsiteView"));
  router.use(WEBSITE_MODULE_API_ROUTES.access, requireEntitlement(db, "enableWebsiteView"));

  function actorOf(req: Request): WebsiteActor {
    const info = getActorInfo(req);
    return info.actorType === "agent" ? { agentId: info.agentId, userId: null } : { agentId: null, userId: info.actorId };
  }

  /**
   * Site create and update carry a Netlify token, so the error handler hides every 5xx body on them (GRE-2137).
   * A Netlify outage is fixed, token-free copy the panel must still show, so the route answers it itself.
   * Returns null when it has answered.
   */
  async function orNetlifyOutage<T>(res: Response, work: Promise<T>): Promise<T | null> {
    try {
      return await work;
    } catch (err) {
      const details = err instanceof HttpError ? (err.details as { code?: unknown } | undefined) : undefined;
      if (!(err instanceof HttpError) || details?.code !== "website_connect_netlify_unavailable") throw err;
      res.status(err.status).json({ error: err.message, code: details.code, details: err.details });
      return null;
    }
  }

  /**
   * Throws 403 when the caller has no such permission at all; returns false when only the site scope excludes it.
   * `refusal` names the message for this route when the generic one does not fit (people and agents).
   */
  async function allowed(
    req: Request,
    companyId: string,
    permission: WebsitePermission,
    siteId?: string,
    refusal?: { person?: WebsiteMessageKey; agent?: WebsiteMessageKey },
  ) {
    // Agents never hold website:publish (ADR section 6): say so, and say what they can do instead.
    if (permission === "website:publish" && req.actor.type === "agent") {
      throw new HttpError(403, WEBSITE_MESSAGES[refusal?.agent ?? "agent.publish_refused"], { code: "website_publish_agent_refused", permission });
    }
    const decision = await access.decide({
      actor: req.actor,
      action: permission,
      resource: { type: "company", companyId },
      scope: siteId ? { siteId } : null,
    });
    if (decision.allowed) return true;
    if (decision.reason === "deny_scope" && siteId) return false;
    throw new HttpError(403, WEBSITE_MESSAGES[refusal?.person ?? REFUSAL[permission]], { code: "website_permission_missing", permission });
  }

  /** Company access, permission, then the site by (company_id, id) or 404. */
  async function siteFor(
    req: Request,
    res: Response,
    permission: WebsitePermission,
    refusal?: { person?: WebsiteMessageKey; agent?: WebsiteMessageKey },
  ): Promise<SiteRow | null> {
    const companyId = req.params.companyId as string;
    const siteId = req.params.siteId as string;
    assertCompanyAccess(req, companyId);
    // A malformed id is simply not found (never a database error).
    const idsValid = ["siteId", "pageId", "entryId", "optionId", "revisionId", "releaseId"].every((key) => req.params[key] === undefined || UUID_RE.test(req.params[key] as string));
    const permitted = (await allowed(req, companyId, permission, siteId, refusal)) && idsValid;
    const site = permitted ? await service.getSite(companyId, siteId) : null;
    if (!site) {
      res.status(404).json({ error: NOT_FOUND });
      return null;
    }
    return site;
  }

  /** The site a signed media link names, when its signature is good and unexpired; else null. */
  async function signedMediaSite(req: Request): Promise<SiteRow | null> {
    const companyId = req.params.companyId as string;
    const siteId = req.params.siteId as string;
    const sig = req.query.sig;
    const secret = mediaLinkSecret();
    if (!secret || typeof sig !== "string" || !UUID_RE.test(companyId) || !UUID_RE.test(siteId)) return null;
    if (!verifyWebsiteMediaLink(secret, { companyId, siteId, file: req.params.file as string }, sig)) return null;
    return service.getSite(companyId, siteId);
  }

  /** Writes to pages and entries need a connected site: a disconnected (archived) site answers 409. */
  async function writableSiteFor(req: Request, res: Response, refusal?: { person?: WebsiteMessageKey; agent?: WebsiteMessageKey }): Promise<SiteRow | null> {
    const site = await siteFor(req, res, "website:edit", refusal);
    if (site?.archivedAt) {
      throw conflict("This site is disconnected. Connect it again before you edit or Publish.", { code: "website_site_disconnected" });
    }
    return site;
  }

  async function log(req: Request, companyId: string, action: string, entityType: string, entityId: string, details?: Record<string, unknown>) {
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action,
      entityType,
      entityId,
      agentId: actor.agentId,
      runId: actor.runId,
      details,
    });
  }

  async function assertPropertyInCompany(companyId: string, propertyId: string | null | undefined) {
    if (!propertyId) return;
    const [row] = await db
      .select({ id: websiteProperties.id })
      .from(websiteProperties)
      .where(and(eq(websiteProperties.id, propertyId), eq(websiteProperties.companyId, companyId)));
    if (!row) throw unprocessable("That website property is not in this company", { code: "website_property_not_found" });
  }

  /** The origins GSAM is served from: the configured ones and this request's. */
  function gsamOriginsFor(req: Request) {
    const host = req.get("host");
    return [...(options.gsamOrigins ?? []), ...(host ? [`${req.protocol}://${host}`] : [])];
  }

  /** Rule C1.1, on every save of the setting and again when the editor opens. */
  function editorOriginProblem(req: Request, site: Pick<SiteRow, "domain">, editorFrameOrigin: string) {
    return checkWebsiteEditorOrigin(editorFrameOrigin, {
      publicOrigin: `https://${site.domain}`,
      gsamOrigins: gsamOriginsFor(req),
      allowLocalhost: options.allowLocalhostEditor,
    });
  }

  /** The stored form of a new editor frame origin, or a 422. */
  function normaliseEditorFrameOrigin(req: Request, domain: string, value: string | null | undefined) {
    if (value === undefined || value === null) return value;
    const problem = editorOriginProblem(req, { domain }, value);
    if (problem) throw unprocessable(EDITOR_ORIGIN_PROBLEMS[problem], { code: "website_editor_origin_refused", problem });
    return parseWebsiteEditorOrigin(value, { allowLocalhost: options.allowLocalhostEditor });
  }

  function sendSave(res: Response, result: WebsiteSaveResult) {
    const status = result.state === "saved" ? 200 : result.state === "conflict" ? 409 : 422;
    res.status(status).json(result);
  }

  // ---- sites ----

  /** The site as the API returns it: the token secret's name, never its value. */
  async function siteView(row: SiteRow) {
    return toWebsiteSite(row, await service.tokenSecretName(row));
  }

  router.get(WEBSITE_MODULE_API_ROUTES.sites, async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const rows = await service.listSites(companyId);
    const visible = [];
    for (const row of rows) {
      if (await allowed(req, companyId, "website:view", row.id)) visible.push(await siteView(row));
    }
    res.json(visible);
  });

  // What the caller may do, so the page shows only the buttons the routes above will accept (GRE-2136).
  // Same decision as `allowed`: with no siteId it is the company-wide right (connect a site), with one
  // it is that site's right (change it). A site outside this company answers all false.
  router.get(WEBSITE_MODULE_API_ROUTES.access, async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const siteId = typeof req.query.siteId === "string" && req.query.siteId ? req.query.siteId : undefined;
    const none: WebsiteAccess = { view: false, edit: false, publish: false };
    if (siteId && !(UUID_RE.test(siteId) && (await service.getSite(companyId, siteId)))) {
      res.json(none);
      return;
    }
    const can = async (permission: WebsitePermission) => {
      if (permission === "website:publish" && req.actor.type === "agent") return false;
      const decision = await access.decide({
        actor: req.actor,
        action: permission,
        resource: { type: "company", companyId },
        scope: siteId ? { siteId } : null,
      });
      return decision.allowed;
    };
    const result: WebsiteAccess = { view: await can("website:view"), edit: await can("website:edit"), publish: await can("website:publish") };
    res.json(result);
  });

  // Saved secrets a person with Publish rights can choose as a site's Netlify token: names only.
  router.get(WEBSITE_MODULE_API_ROUTES.tokenSecrets, async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    await allowed(req, companyId, "website:publish", undefined, { person: "perm.settings" });
    res.json(await service.listTokenSecrets(companyId));
  });

  router.post(WEBSITE_MODULE_API_ROUTES.sites, validate(createWebsiteSiteSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    await allowed(req, companyId, "website:publish", undefined, { person: "perm.settings" });
    await assertPropertyInCompany(companyId, req.body.propertyId);
    const editorFrameOrigin = normaliseEditorFrameOrigin(req, req.body.domain, req.body.editorFrameOrigin);
    const row = await orNetlifyOutage(res, service.createSite(companyId, { ...req.body, editorFrameOrigin }, actorOf(req)));
    if (!row) return;
    await log(req, companyId, "website.site_connected", "website_site", row.id, {
      domain: row.domain,
      netlifyToken: Boolean(row.netlifyTokenSecretId),
      netlifyTokenSource: row.netlifyTokenSecretId ? (row.netlifyTokenSecretOwned ? "own" : "shared") : null,
      editorFrameOrigin: row.editorFrameOrigin,
    });
    res.status(201).json(await siteView(row));
  });

  router.get(WEBSITE_MODULE_API_ROUTES.site, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    res.json(await siteView(site));
  });

  router.patch(WEBSITE_MODULE_API_ROUTES.site, validate(updateWebsiteSiteSchema), async (req, res) => {
    const site = await siteFor(req, res, "website:publish", { person: "perm.settings" });
    if (!site) return;
    await assertPropertyInCompany(site.companyId, req.body.propertyId);
    const input = { ...req.body };
    if (input.editorFrameOrigin !== undefined) {
      input.editorFrameOrigin = normaliseEditorFrameOrigin(req, input.domain ?? site.domain, input.editorFrameOrigin);
    } else if (input.domain !== undefined && site.editorFrameOrigin && editorOriginProblem(req, { domain: input.domain }, site.editorFrameOrigin)) {
      throw unprocessable(EDITOR_ORIGIN_PROBLEMS["public-origin"], { code: "website_editor_origin_refused", problem: "public-origin" });
    }
    const row = await orNetlifyOutage(res, service.updateSite(site, input, actorOf(req)));
    if (!row) return;
    const fields = Object.keys(req.body).map((key) => {
      if (key === "netlifyToken") return site.netlifyTokenSecretId && site.netlifyTokenSecretOwned ? "netlifyToken (rotated)" : "netlifyToken (new site secret)";
      if (key === "netlifyTokenSecretId") return req.body.netlifyTokenSecretId ? "netlifyTokenSecretId (shared secret linked)" : "netlifyTokenSecretId (unlinked)";
      return key;
    });
    await log(req, site.companyId, "website.site_updated", "website_site", site.id, { fields });
    // Rule C2.2 and C2.3: old and new value in the log; the live event tells open editors to close.
    if (row.editorFrameOrigin !== site.editorFrameOrigin) {
      await log(req, site.companyId, "website.site_editor_origin_changed", "website_site", site.id, {
        from: site.editorFrameOrigin,
        to: row.editorFrameOrigin,
      });
    }
    res.json(await siteView(row));
  });

  // ---- home (the Website Home tab, 24 Oct 2026) ----

  router.get(WEBSITE_MODULE_API_ROUTES.home, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    res.json(await home.summary(site, gsamOriginsFor(req)));
  });

  // ---- style (the Website Style tab and the agents' style read, GRE-2520) ----

  router.get(WEBSITE_MODULE_API_ROUTES.style, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    res.json(await style.read(site, { fresh: req.query.fresh === "1" }));
  });

  // ---- front door and enquiries ----

  router.get(WEBSITE_MODULE_API_ROUTES.enquiries, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    const rows = await enquiries.list(site.companyId, site.id);
    if (rows[0]) {
      const decision = await access.decide({
        actor: req.actor,
        action: "pipelines:cases",
        resource: { type: "company", companyId: site.companyId },
        scope: { pipelineId: rows[0].pipelineId },
      });
      if (!decision.allowed) throw new HttpError(403, decision.explanation, { code: "pipeline_cases_forbidden" });
    }
    res.json(rows.map((row) => ({
      id: row.id,
      pipelineId: row.pipelineId,
      title: row.title,
      organisationId: row.organisationId,
      contactEmail: typeof row.fields.contactEmail === "string" ? row.fields.contactEmail : null,
      source: typeof row.fields.source === "string" ? row.fields.source : null,
      page: typeof row.fields.page === "string" ? row.fields.page : null,
      submittedAt: typeof row.fields.submittedAt === "string" ? row.fields.submittedAt : null,
      createdAt: row.createdAt.toISOString(),
    })));
  });

  router.post(WEBSITE_MODULE_API_ROUTES.enquiriesCheck, async (req, res) => {
    const site = await siteFor(req, res, "website:edit");
    if (!site) return;
    assertBoard(req);
    if (!options.enquiryReader) throw conflict("The website data bridge is not connected yet", { code: "website_bridge_unavailable" });
    const result = await enquiries.importFromBridge(site.companyId, site.id, options.enquiryReader);
    await log(req, site.companyId, "website.enquiries.checked", "website_site", site.id, result);
    res.json(result);
  });

  // ---- pages ----

  router.get(WEBSITE_MODULE_API_ROUTES.pages, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    res.json(await service.listPages(site.companyId, site.id, req.query.includeArchived === "true"));
  });

  router.post(WEBSITE_MODULE_API_ROUTES.pages, validate(createWebsitePageSchema), async (req, res) => {
    const site = await writableSiteFor(req, res);
    if (!site) return;
    const page = await service.createPage(site.companyId, site.id, req.body, actorOf(req));
    await log(req, site.companyId, "website.page_created", "website_page", page.id, { siteId: site.id, slug: page.slug });
    res.status(201).json(page);
  });

  async function sitePageFor(
    req: Request,
    res: Response,
    permission: WebsitePermission,
    refusal?: { agent?: WebsiteMessageKey },
  ): Promise<{ site: SiteRow; page: PageRow } | null> {
    // Edits (save, restore, page changes) need a connected site; reads do not.
    const site = permission === "website:edit" ? await writableSiteFor(req, res, refusal) : await siteFor(req, res, permission, refusal);
    if (!site) return null;
    const page = await service.getPageRow(site.companyId, site.id, req.params.pageId as string);
    if (!page) {
      res.status(404).json({ error: NOT_FOUND });
      return null;
    }
    return { site, page };
  }

  async function pageFor(req: Request, res: Response, permission: WebsitePermission, refusal?: { agent?: WebsiteMessageKey }) {
    return (await sitePageFor(req, res, permission, refusal))?.page ?? null;
  }

  router.get(WEBSITE_MODULE_API_ROUTES.page, async (req, res) => {
    const page = await pageFor(req, res, "website:view");
    if (!page) return;
    const detail = await service.pageDetail(page);
    if (!detail) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    res.json(detail);
  });

  router.patch(WEBSITE_MODULE_API_ROUTES.page, validate(updateWebsitePageSchema), async (req, res) => {
    const page = await pageFor(req, res, "website:edit");
    if (!page) return;
    const updated = await service.updatePage(page, req.body);
    await log(req, page.companyId, "website.page_updated", "website_page", page.id, { siteId: page.siteId, fields: Object.keys(req.body) });
    const { doc } = await service.withDoc(updated);
    res.json(toWebsitePage(updated, doc));
  });

  router.put(WEBSITE_MODULE_API_ROUTES.pageContent, validate(saveWebsiteContentSchema), async (req, res) => {
    const found = await sitePageFor(req, res, "website:edit");
    if (!found) return;
    const { site, page } = found;
    if (page.archivedAt) {
      sendSave(res, { state: "failed", code: "archived", message: "This page is archived. Restore it before editing." });
      return;
    }
    // Rule C2.4: a save from an editor session opened on an older editor address never lands.
    if (req.body.editorOrigin !== undefined && req.body.editorOrigin !== site.editorFrameOrigin) {
      sendSave(res, {
        state: "failed",
        code: "origin-changed",
        message: "The editor address for this site changed. Reload to continue.",
      });
      return;
    }
    const result = await service.store.saveRevision({
      companyId: page.companyId,
      documentId: page.documentId,
      content: req.body.content,
      baseRevisionId: req.body.baseRevisionId,
      changeSummary: req.body.changeSummary,
      actor: actorOf(req),
    });
    if (result.state === "saved") {
      await log(req, page.companyId, "website.page_saved", "website_page", page.id, { siteId: page.siteId, revisionNumber: result.revisionNumber });
    }
    sendSave(res, result);
  });

  router.post(WEBSITE_MODULE_API_ROUTES.pageArchive, async (req, res) => {
    const page = await pageFor(req, res, "website:edit");
    if (!page) return;
    const updated = await service.archivePage(page);
    await log(req, page.companyId, "website.page_archived", "website_page", page.id, { siteId: page.siteId, slug: page.slug });
    const { doc } = await service.withDoc(updated);
    res.json(toWebsitePage(updated, doc));
  });

  router.get(WEBSITE_MODULE_API_ROUTES.pageRevisions, async (req, res) => {
    const page = await pageFor(req, res, "website:view");
    if (!page) return;
    res.json(await service.store.listRevisions(page.companyId, page.documentId));
  });

  router.get(WEBSITE_MODULE_API_ROUTES.pageRevision, async (req, res) => {
    const page = await pageFor(req, res, "website:view");
    if (!page) return;
    const found = await service.pageRevision(page, req.params.revisionId as string);
    if (!found) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    let content: unknown = null;
    try {
      content = JSON.parse(found.body);
    } catch {
      content = null;
    }
    res.json({ revision: found.revision, content });
  });

  router.post(WEBSITE_MODULE_API_ROUTES.pageRevisionRestore, validate(restoreWebsiteRevisionSchema), async (req, res) => {
    const page = await pageFor(req, res, "website:edit");
    if (!page) return;
    if (page.archivedAt) {
      sendSave(res, { state: "failed", code: "archived", message: "This page is archived. Restore it before editing." });
      return;
    }
    const revisionId = req.params.revisionId as string;
    const result = await service.restorePageRevision(page, revisionId, req.body.baseRevisionId, actorOf(req));
    if (!result) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    if (result.state === "saved") {
      await log(req, page.companyId, "website.page_restored", "website_page", page.id, {
        siteId: page.siteId,
        restoredRevisionId: revisionId,
        revisionNumber: result.revisionNumber,
      });
    }
    sendSave(res, result);
  });

  router.get(WEBSITE_MODULE_API_ROUTES.pageEditor, async (req, res) => {
    // website:view is enough to load the draft (preview); every save checks website:edit again.
    const found = await sitePageFor(req, res, "website:view");
    if (!found) return;
    const { site, page } = found;
    // No editor without a frame origin that passes rule C1.1 now.
    if (!site.editorFrameOrigin) {
      throw unprocessable("Set the editor address for this site before editing pages.", { code: "website_editor_origin_missing" });
    }
    const problem = editorOriginProblem(req, site, site.editorFrameOrigin);
    if (problem) throw unprocessable(EDITOR_ORIGIN_PROBLEMS[problem], { code: "website_editor_origin_refused", problem });
    const load = await service.editorLoad(site, page, site.editorFrameOrigin);
    if (!load) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    res.json(load);
  });

  // Live design on a website page (plan revision 8 on GRE-1831): Impeccable's tools on the page,
  // the agent's versions in place, every kept change a new page revision.
  const liveKey = (pageId: string) => `website-page:${pageId}`;

  router.post(WEBSITE_MODULE_API_ROUTES.pageLive, async (req, res) => {
    assertBoard(req);
    const found = await sitePageFor(req, res, "website:edit");
    if (!found) return;
    const { site, page } = found;
    if (page.archivedAt) {
      res.status(422).json({ error: "This page is archived. Restore it before editing." });
      return;
    }
    const doc = await service.store.readDocument(page.companyId, page.documentId);
    if (!doc?.latestRevisionId) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    const joining = openLiveDesignFor(liveKey(page.id));
    const agentId =
      joining?.agentId ??
      (await pickLiveDesigner(db, page.companyId)) ??
      (await websiteTeamAgent(db, page.companyId, site.propertyId ?? null)).id;
    if (!agentId) {
      res.status(422).json({ error: "No agent can design this page: mark an agent as the live designer first." });
      return;
    }
    const { session, needsWake } = startLiveDesign({
      companyId: page.companyId,
      issueId: liveKey(page.id),
      attachmentId: joining?.attachmentId ?? doc.latestRevisionId,
      agentId,
      // The real engine draws the page on the site's editor host when it has one (it runs every island).
      source: websitePageSource(service.store, page, () => loadWebsiteChrome(db, service, page.companyId, page.siteId), siteAssetOrigin(site.editorFrameOrigin)),
      // Website pages may place the site's islands (GRE-3786), so the agent always gets the list.
      islands: islandsForAgents(await loadCompanyIslandManifest(db, page.companyId)),
      userId: getActorInfo(req).actorType === "user" ? getActorInfo(req).actorId : null,
    });
    if (needsWake && options.heartbeat) {
      await wakeLiveDesignAgent(options.heartbeat, { session, onTaskIssueId: null, fileName: `${page.title} (${page.slug})`, actorId: getActorInfo(req).actorId });
    }
    await log(req, page.companyId, "website.live_design_started", "website_page", page.id, { siteId: site.id, sessionId: session.id, agentId, woke: needsWake });
    res.json(viewLiveDesign(session) satisfies LiveDesignView);
  });

  router.get(WEBSITE_MODULE_API_ROUTES.pageLiveFrame, async (req, res) => {
    const found = await sitePageFor(req, res, "website:view");
    if (!found) return;
    const { site, page } = found;
    const revisionId = typeof req.query.revision === "string" ? req.query.revision : "";
    // The page as the build shows it: shared header and footer, the site stylesheet, the site's images and fonts.
    const assetOrigin = siteAssetOrigin(site.devPreviewUrl ?? site.livePreviewUrl);
    let html: string;
    try {
      const mediaSecret = mediaLinkSecret();
      const signMedia = mediaSecret ? (file: string) => signWebsiteMediaLink(mediaSecret, { companyId: page.companyId, siteId: page.siteId, file }) : undefined;
      // ?session=: the editor's edits not saved yet show too, so the frame can reload after an Undo or Redo.
      html = await websitePageFrame(service.store, page, () => loadWebsiteChrome(db, service, page.companyId, page.siteId), revisionId, assetOrigin, signMedia, liveDesignPreviewOps(req.query.session, revisionId, page.companyId));
      html = withIslandPlaceholders(html, (await loadCompanyIslandManifest(db, page.companyId)).placeholderCss);
    } catch (err) {
      if (err instanceof LiveDesignConflict) {
        res.status(404).json({ error: NOT_FOUND });
        return;
      }
      throw err;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    // The attachment sandbox, plus modals for Impeccable's confirm prompts.
    // The site's media entries load from GSAM itself (GRE-4265), so they show before a release.
    let csp = HTML_ATTACHMENT_CSP.replace(/^sandbox /, "sandbox allow-modals ").replace("img-src data: blob:", "img-src data: blob: 'self'").replace("media-src data: blob:", "media-src data: blob: 'self'");
    if (assetOrigin) csp = csp.replace("font-src data:", `font-src data: ${assetOrigin}`).replace("img-src data: blob:", `img-src data: blob: ${assetOrigin}`).replace("media-src data: blob:", `media-src data: blob: ${assetOrigin}`);
    res.setHeader("Content-Security-Policy", csp);
    res.status(200).send(injectImpeccableLive(html));
  });

  // The draft for the site's /live-design route, sent into that frame by GSAM's page (frame protocol).
  router.get(WEBSITE_MODULE_API_ROUTES.pageLiveDraft, async (req, res) => {
    const found = await sitePageFor(req, res, "website:view");
    if (!found) return;
    const { page } = found;
    const revisionId = typeof req.query.revision === "string" ? req.query.revision : "";
    try {
      res.setHeader("Cache-Control", "no-store");
      res.json(await websitePageDraft(service.store, page, () => loadWebsiteChrome(db, service, page.companyId, page.siteId), revisionId, liveDesignPreviewOps(req.query.session, revisionId, page.companyId)));
    } catch (err) {
      if (err instanceof LiveDesignConflict) {
        res.status(404).json({ error: NOT_FOUND });
        return;
      }
      throw err;
    }
  });

  // The site stylesheet as plain CSS, so an agent can read the classes and tokens a page may use.
  // What the editor's deploy button would put live. Read only, cached a minute, and a 503 (never a
  // broken editor) when GitHub or Netlify cannot say. Tokens stay server-side.
  router.get(WEBSITE_MODULE_API_ROUTES.siteDeployChanges, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    try {
      res.json(await cachedDeployChanges(site.id, async () => {
        if (!site.netlifyTokenSecretId) throw new Error("no Netlify token");
        const netlifyToken = await secretService(db).resolveSecretValue(site.companyId, site.netlifyTokenSecretId, "latest", {
          accessContext: { consumerType: "system", consumerId: `website-deploy-changes:${site.id}`, configPath: "netlify.token", actorType: "system" },
        });
        // The Website project's GitHub grant, the one its agents work in the website repo with.
        const auth = await createGitRemoteAuthProvider(db, site.companyId, { projectId: WEBSITE_PROJECT_ID, operation: "inspect" })(`https://github.com/${WEBSITE_REPO}.git`);
        const githubToken = auth?.env[GIT_CREDENTIAL_TOKEN_ENV_KEY];
        if (!githubToken) throw new Error("no GitHub token");
        return loadDeployChanges({ netlifySiteId: site.netlifySiteId, netlifyToken, githubToken, storeName: site.blobsStoreName });
      }));
    } catch (err) {
      logger.warn({ siteId: site.id, err: err instanceof Error ? err.message : String(err) }, "Website deploy changes unavailable");
      res.status(503).json({ error: "The change list is not available right now." });
    }
  });

  // ---- Deploy and Roll back of the public site (John, 11 Nov 2026) ----

  /** The real GitHub and Netlify, with the site's Netlify token (read) and the Website project's GitHub grant. */
  async function productionFor(site: SiteRow) {
    if (options.production) return options.production(site);
    if (!site.netlifyTokenSecretId) throw new Error("no Netlify token");
    const netlifyToken = await secretService(db).resolveSecretValue(site.companyId, site.netlifyTokenSecretId, "latest", {
      accessContext: { consumerType: "system", consumerId: `website-production:${site.id}`, configPath: "netlify.token", actorType: "system" },
    });
    const auth = await createGitRemoteAuthProvider(db, site.companyId, { projectId: WEBSITE_PROJECT_ID, operation: "inspect" })(`https://github.com/${WEBSITE_REPO}.git`);
    const githubToken = auth?.env[GIT_CREDENTIAL_TOKEN_ENV_KEY];
    if (!githubToken) throw new Error("no GitHub token");
    return productionClient({ netlifySiteId: site.netlifySiteId, netlifyToken, githubToken, storeName: site.blobsStoreName });
  }

  /**
   * Deploy and Roll back: a person signed in to GSAM in a browser (not an API key, not an agent, not the local
   * board), active in the company, with an explicit website:deploy grant. Role defaults and instance admin do not
   * count: it is John's alone until he grants it to someone.
   */
  async function deployerOf(req: Request, companyId: string): Promise<string | null> {
    const actor = req.actor;
    if (actor.type !== "board" || actor.source !== "session" || !actor.userId) return null;
    const [row] = await db
      .select({ id: principalPermissionGrants.id })
      .from(principalPermissionGrants)
      .innerJoin(companyMemberships, and(
        eq(companyMemberships.companyId, principalPermissionGrants.companyId),
        eq(companyMemberships.principalType, "user"),
        eq(companyMemberships.principalId, principalPermissionGrants.principalId),
        eq(companyMemberships.status, "active"),
      ))
      .where(and(
        eq(principalPermissionGrants.companyId, companyId),
        eq(principalPermissionGrants.principalType, "user"),
        eq(principalPermissionGrants.principalId, actor.userId),
        eq(principalPermissionGrants.permissionKey, "website:deploy"),
      ));
    return row ? actor.userId : null;
  }

  async function requireDeployer(req: Request, site: SiteRow) {
    const userId = await deployerOf(req, site.companyId);
    if (!userId) throw new HttpError(403, "Only John can Deploy or Roll back the public site.", { code: "website_deploy_refused" });
    if (site.netlifySiteId !== PUBLIC_NETLIFY_SITE_ID) throw conflict("Deploy is only for greatstoneint.com.", { code: "website_deploy_wrong_site" });
    return userId;
  }

  /**
   * Approved pages and entries that differ from what is live: what Deploy straight to live sends with main's head.
   * Compared with the live content release's manifest (6 Dec: every approved item stays "approved" after it ships,
   * so the list held all 300 site items). With no live release on record, every approved item is listed.
   */
  async function approvedContent(site: SiteRow, liveRelease: number | null) {
    const [live] = liveRelease === null ? [] : await db.select({ manifest: websiteRelease.manifest }).from(websiteRelease)
      .where(and(eq(websiteRelease.companyId, site.companyId), eq(websiteRelease.siteId, site.id), eq(websiteRelease.number, liveRelease)));
    const manifest = (live?.manifest ?? {}) as { pages?: { pageId: string; revisionId: string }[]; entries?: { entryId: string; revisionId: string }[] };
    const livePages = new Map((manifest.pages ?? []).map((p) => [p.pageId, p.revisionId]));
    const liveEntries = new Map((manifest.entries ?? []).map((e) => [e.entryId, e.revisionId]));
    const known = Boolean(live);
    const pages = await db.select({ id: websitePage.id, revision: websitePage.approvedRevisionId, title: websitePage.title, slug: websitePage.slug }).from(websitePage)
      .where(and(eq(websitePage.companyId, site.companyId), eq(websitePage.siteId, site.id), eq(websitePage.status, "approved"), isNull(websitePage.archivedAt)))
      .orderBy(asc(websitePage.slug));
    const entries = await db.select({ id: websiteEntry.id, revision: websiteEntry.approvedRevisionId, collection: websiteEntry.collection, key: websiteEntry.entryKey }).from(websiteEntry)
      .where(and(eq(websiteEntry.companyId, site.companyId), eq(websiteEntry.siteId, site.id), eq(websiteEntry.status, "approved"), isNull(websiteEntry.archivedAt)))
      .orderBy(asc(websiteEntry.collection), asc(websiteEntry.entryKey));
    const changed = <T extends { id: string; revision: string | null }>(rows: T[], liveMap: Map<string, string>) =>
      known ? rows.filter((row) => liveMap.get(row.id) !== row.revision) : rows;
    return {
      pages: changed(pages, livePages).map((p) => `${p.title} (/${p.slug.replace(/^\//, "")})`),
      entries: changed(entries, liveEntries).map((e) => `${e.collection}: ${e.key}`),
    };
  }

  const runningRefusal = () => conflict("A Deploy or Roll back is already running. Wait for it to finish.", { code: "website_deploy_running" });

  router.get(WEBSITE_MODULE_API_ROUTES.production, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    if (site.netlifySiteId !== PUBLIC_NETLIFY_SITE_ID) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    const userId = await deployerOf(req, site.companyId);
    try {
      const status = await (await productionFor(site)).status();
      // The public half is not a secret, but only the person who sets up the GitHub side needs it.
      const publicKey = userId ? rawPublicKey(await deploySigningKey(secretService(db), site.companyId, userId)) : null;
      const body: WebsiteProductionStatus = { ...status, direct: { ...status.direct, approved: await approvedContent(site, status.live.release) }, canDeploy: Boolean(userId), publicKey };
      res.json(body);
    } catch (err) {
      logger.warn({ siteId: site.id, err: err instanceof Error ? err.message : String(err) }, "Website production status unavailable");
      res.status(503).json({ error: "GSAM cannot read Live and Staging right now, so Deploy is off. Try again in a minute." });
    }
  });

  router.post(WEBSITE_MODULE_API_ROUTES.productionDeploy, validate(z.object({ stagingCommit: z.string().regex(/^[0-9a-f]{40}$/), stagingRelease: z.number().int().positive() })), async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    const userId = await requireDeployer(req, site);
    const client = await productionFor(site);
    const status = await client.status();
    if (status.runs.some((run) => run.status !== "completed")) throw runningRefusal();
    if (!status.workflowReady) throw conflict("The production workflow is not set up in GitHub yet, so nothing was deployed.", { code: "website_deploy_not_set_up" });
    if (status.staging.commit !== req.body.stagingCommit || status.staging.release !== req.body.stagingRelease) {
      throw conflict("Staging changed since you opened this. Look at the new list, then Deploy again.", { code: "website_deploy_staging_moved" });
    }
    if (status.blockers.length) throw conflict(deployRefusal(status.blockers), { code: "website_deploy_blocked" });
    const pointer = await client.stagingPointer();
    if (!pointer || pointer.release !== req.body.stagingRelease) throw conflict("Staging changed since you opened this. Look at the new list, then Deploy again.", { code: "website_deploy_staging_moved" });
    const key = await deploySigningKey(secretService(db), site.companyId, userId);
    const { id, ticket } = signDeployTicket(key, { action: "deploy", mode: "staging", sha: req.body.stagingCommit, release: pointer.release, sha256: pointer.sha256 }, userId);
    await client.dispatch("deploy", id, ticket);
    await log(req, site.companyId, "website.production_deploy_started", "website_site", site.id, { request: id, commit: req.body.stagingCommit, release: pointer.release });
    res.status(202).json({ request: id });
  });

  // Deploy straight to live (John, 13 Nov): main's head and the approved content, skipping staging. Same person-only
  // gate as Deploy; the live check and the automatic put-back still run in the workflow. Staging stays the default.
  router.post(WEBSITE_MODULE_API_ROUTES.productionDeployDirect, validate(z.object({ mainCommit: z.string().regex(/^[0-9a-f]{40}$/), confirm: z.literal("live") })), async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    const userId = await requireDeployer(req, site);
    const client = await productionFor(site);
    const status = await client.status();
    if (status.runs.some((run) => run.status !== "completed")) throw runningRefusal();
    if (!status.workflowReady) throw conflict("The production workflow is not set up in GitHub yet, so nothing was deployed.", { code: "website_deploy_not_set_up" });
    if (!status.direct.supported) throw conflict("The website does not take Deploy straight to live yet (its update is waiting for John's review), so nothing was deployed.", { code: "website_direct_not_supported" });
    const main = await client.mainHead();
    if (main.sha !== req.body.mainCommit) throw conflict("main changed since you opened this. Look at the new list, then deploy again.", { code: "website_deploy_main_moved" });
    const release = await publish.stageForLive(site, { userId });
    const key = await deploySigningKey(secretService(db), site.companyId, userId);
    const { id, ticket } = signDeployTicket(key, { action: "deploy", mode: "direct", sha: main.sha, release: release.number, sha256: release.sha256 }, userId);
    await client.dispatch("direct", id, ticket);
    await log(req, site.companyId, "website.production_direct_deploy_started", "website_site", site.id, { request: id, commit: main.sha, release: release.number });
    res.status(202).json({ request: id, release: release.number });
  });

  router.post(WEBSITE_MODULE_API_ROUTES.productionRollback, validate(z.object({ deployId: z.string().regex(/^[0-9a-f]{24}$/) })), async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    const userId = await requireDeployer(req, site);
    const client = await productionFor(site);
    const status = await client.status();
    if (status.runs.some((run) => run.status !== "completed")) throw runningRefusal();
    if (!status.workflowReady) throw conflict("The production workflow is not set up in GitHub yet, so nothing was rolled back.", { code: "website_deploy_not_set_up" });
    if (status.rollback?.deployId !== req.body.deployId) {
      throw conflict("The live site changed since you opened this. Look again, then Roll back.", { code: "website_rollback_moved" });
    }
    const key = await deploySigningKey(secretService(db), site.companyId, userId);
    const { id, ticket } = signDeployTicket(key, { action: "rollback", deployId: req.body.deployId }, userId);
    await client.dispatch("rollback", id, ticket);
    await log(req, site.companyId, "website.production_rollback_started", "website_site", site.id, { request: id, deployId: req.body.deployId });
    res.status(202).json({ request: id });
  });

  // Staging on the PC (John, 6 Dec): the copy the PC runs reads the approved content from here, free, and reloads it
  // after every approval. Built like Deploy straight to live's release, but nothing is saved or uploaded.
  router.get(WEBSITE_MODULE_API_ROUTES.stagingRelease, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    if (site.netlifySiteId !== PUBLIC_NETLIFY_SITE_ID) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    const body: WebsiteStagingRelease = await publish.stagingPreview(site);
    res.setHeader("Cache-Control", "no-store");
    res.json(body);
  });

  router.get(WEBSITE_MODULE_API_ROUTES.siteStylesheet, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    const chrome = await loadWebsiteChrome(db, service, site.companyId, site.id);
    if (!chrome) {
      res.status(404).json({ error: "This site has no stylesheet yet. Import its HTML pages first." });
      return;
    }
    res.setHeader("Content-Type", "text/css; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(chrome.stylesheet);
  });

  // One-time import of the site's pages as HTML (GRE-3778 export): new draft revisions, nothing published. People only.
  router.post(WEBSITE_MODULE_API_ROUTES.importHtml, validate(htmlReleaseImportSchema), async (req, res) => {
    assertBoard(req);
    const site = await writableSiteFor(req, res);
    if (!site) return;
    const actor = getActorInfo(req);
    const body = req.body as HtmlReleaseImport & { paths: Record<string, string> };
    const result = await importHtmlRelease(db, service, site, body, { agentId: null, userId: actor.actorType === "user" ? actor.actorId : null }, body.paths);
    await log(req, site.companyId, "website.html_imported", "website_site", site.id, { ...result });
    res.json(result);
  });

  router.post(WEBSITE_MODULE_API_ROUTES.pageLiveRestore, validate(z.object({ revisionId: z.string().uuid() })), async (req, res) => {
    assertBoard(req);
    const found = await sitePageFor(req, res, "website:edit");
    if (!found) return;
    const { site, page } = found;
    const session = openLiveDesignFor(liveKey(page.id));
    if (!session || session.companyId !== page.companyId) {
      res.status(409).json({ error: "Open the page in live design first." });
      return;
    }
    const status = viewLiveDesign(session).status;
    if ((status !== "idle" && status !== "waiting_agent") || session.staged.length) {
      res.status(409).json({ error: "Keep or discard the open versions and edits first, then restore." });
      return;
    }
    const doc = await service.store.readDocument(page.companyId, page.documentId);
    const old = await service.pageRevision(page, req.body.revisionId as string);
    if (!doc?.latestRevisionId || !old) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    const result = await service.restorePageRevision(page, req.body.revisionId as string, doc.latestRevisionId, actorOf(req));
    if (!result || result.state !== "saved") {
      res.status(409).json({ error: result && "message" in result ? result.message : "The restore did not complete." });
      return;
    }
    restoreLiveDesign(session, result.revisionId, old.revision.revisionNumber);
    await log(req, page.companyId, "website.page_restored", "website_page", page.id, {
      siteId: site.id,
      restoredRevisionId: req.body.revisionId,
      revisionNumber: result.revisionNumber,
      via: "live_design",
    });
    res.json(viewLiveDesign(session));
  });

  // Ask an agent (GRE-2350): the page's open comments, for anyone who can see the page.
  router.get(WEBSITE_MODULE_API_ROUTES.pageChangeRequests, async (req, res) => {
    const page = await pageFor(req, res, "website:view");
    if (!page) return;
    res.json(await changeRequests.listOpen(page));
  });

  // Click to change (GRE-2121) and Ask an agent (GRE-2350): website:edit, the
  // page in this company, and the picked block (if any) in that revision of
  // the page. One task per requestId.
  router.post(WEBSITE_MODULE_API_ROUTES.pageChangeRequests, validate(createWebsiteChangeRequestSchema), async (req, res) => {
    const found = await sitePageFor(req, res, "website:edit");
    if (!found) return;
    const { site, page } = found;
    const revision = await service.pageRevision(page, req.body.pageRevisionId);
    if (!revision) {
      throw unprocessable("That version of the page is not found. Reload the preview and pick the block again.", { code: "website_change_revision_unknown" });
    }
    const { result, created } = await changeRequests.create({ site, page, revisionBody: revision.body, request: req.body, actor: actorOf(req) });
    if (created) {
      await log(req, site.companyId, "website.change_requested", "website_page", page.id, {
        siteId: site.id,
        issueId: result.issueId,
        blockId: req.body.blockId,
        blockType: req.body.blockType,
        pageRevisionId: req.body.pageRevisionId,
        width: req.body.width,
      });
    }
    res.status(created ? 201 : 200).json(result);
  });

  // GRE-2527: an image the person attached to Ask an agent, stored on that
  // page's change request task. website:edit, the task in this company and on
  // this page. The bytes must be PNG, JPEG, WebP or GIF, whatever the name or
  // the browser says: no SVG, nothing a browser could run. At most 8 MB.
  const changeImageUpload = multer({
    storage: multer.memoryStorage(),
    defParamCharset: "utf8",
    limits: { fileSize: WEBSITE_CHANGE_IMAGE_MAX_BYTES, files: 1 },
  });
  router.post(WEBSITE_MODULE_API_ROUTES.pageChangeRequestImages, async (req, res) => {
    const found = await sitePageFor(req, res, "website:edit");
    if (!found) return;
    const { page } = found;
    const issueId = req.params.issueId as string;
    const issue = UUID_RE.test(issueId) ? await issues.getById(issueId) : null;
    if (!issue || !isWebsiteChangeRequestFor(issue, page)) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    if (!options.storage) {
      res.status(503).json({ error: "Image upload is not set up on this server." });
      return;
    }
    // The request takes at most 10 attachments, plus the screenshot and the drawing's two files.
    if ((await issues.listAttachments(issue.id)).length >= WEBSITE_CHANGE_MAX_ATTACHMENTS + 3) {
      res.status(422).json({ error: "This task already has all the images one request takes.", code: "website_change_image_limit" });
      return;
    }
    try {
      await new Promise<void>((resolve, reject) => changeImageUpload.single("file")(req, res, (err: unknown) => (err ? reject(err) : resolve())));
    } catch (err) {
      if (err instanceof multer.MulterError) {
        res.status(422).json({
          error: err.code === "LIMIT_FILE_SIZE" ? "The image is larger than 8 MB. Make it smaller and try again." : err.message,
          code: err.code === "LIMIT_FILE_SIZE" ? "website_change_image_too_large" : "website_change_image_invalid",
        });
        return;
      }
      throw err;
    }
    const file = (req as Request & { file?: { buffer: Buffer; originalname: string } }).file;
    if (!file || file.buffer.length === 0) {
      res.status(422).json({ error: "Choose an image to attach.", code: "website_change_image_missing" });
      return;
    }
    const contentType = sniffWebsiteChangeImage(file.buffer);
    if (!contentType) {
      res.status(422).json({ error: "Attach a PNG, JPEG, WebP or GIF image. Other files, SVG included, are not taken.", code: "website_change_image_type" });
      return;
    }
    const actor = getActorInfo(req);
    const stored = await options.storage.putFile({
      companyId: page.companyId,
      namespace: `issues/${issue.id}`,
      originalFilename: file.originalname || null,
      contentType,
      body: file.buffer,
    });
    const attachment = await issues.createAttachment({
      issueId: issue.id,
      issueCommentId: null,
      provider: stored.provider,
      objectKey: stored.objectKey,
      contentType: stored.contentType,
      byteSize: stored.byteSize,
      sha256: stored.sha256,
      originalFilename: stored.originalFilename,
      createdByAgentId: actor.agentId,
      createdByUserId: actor.actorType === "user" ? actor.actorId : null,
      createdByRunId: actor.runId,
    });
    await log(req, page.companyId, "website.change_image_attached", "issue", issue.id, {
      siteId: page.siteId,
      pageId: page.id,
      attachmentId: attachment.id,
      contentType,
      byteSize: stored.byteSize,
    });
    const body: WebsiteChangeImage = {
      attachmentId: attachment.id,
      issueId: issue.id,
      contentType,
      byteSize: stored.byteSize,
      originalFilename: stored.originalFilename ?? null,
      contentPath: `/api/attachments/${attachment.id}/content`,
    };
    res.status(201).json(body);
  });

  router.get(WEBSITE_MODULE_API_ROUTES.media, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    res.json(await service.listMedia(site.companyId, site.id));
  });

  // One media entry's file by its site name, for the live design frame before a release (GRE-4265).
  // The live frame's links carry a signature instead, as its sandbox sends no sign-in cookie.
  router.get(WEBSITE_MODULE_API_ROUTES.mediaFile, async (req, res, next) => {
    const signed = req.query.sig !== undefined;
    const site = signed ? await signedMediaSite(req) : await siteFor(req, res, "website:view");
    if (!site) {
      if (signed) res.status(404).json({ error: NOT_FOUND });
      return;
    }
    const name = parseWebsiteMediaFileName(req.params.file as string);
    const file = name && options.storage ? await service.findMediaFile(site.companyId, site.id, name.sha256, name.ext) : null;
    if (!file || !options.storage) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    const object = await options.storage.getObject(site.companyId, file.objectKey);
    res.setHeader("Content-Type", file.contentType || object.contentType || "application/octet-stream");
    res.setHeader("Content-Length", String(file.byteSize || object.contentLength || 0));
    res.setHeader("Cache-Control", "private, max-age=60");
    res.setHeader("X-Content-Type-Options", "nosniff");
    // An SVG opened on its own runs nothing here.
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'");
    object.stream.on("error", next);
    object.stream.pipe(res);
  });

  // ---- media rename and delete (GRE-4785): the entry's name, or out of the next release; the file stays ----

  async function mediaEntryFor(req: Request, res: Response) {
    const entry = await entryFor(req, res, "website:edit");
    if (!entry) return null;
    if (entry.collection !== "media" || entry.archivedAt) {
      res.status(404).json({ error: NOT_FOUND });
      return null;
    }
    return entry;
  }

  // The lookup comes before the body check, so a file name or a foreign id is a 404 whatever is sent.
  router.patch(WEBSITE_MODULE_API_ROUTES.mediaEntry, async (req, res) => {
    const entry = await mediaEntryFor(req, res);
    if (!entry) return;
    const { name } = renameWebsiteMediaSchema.parse(req.body);
    if (name !== entry.entryKey) {
      await service.updateEntry(entry, { entryKey: name });
      await log(req, entry.companyId, "website.media_renamed", "website_entry", entry.id, { siteId: entry.siteId, from: entry.entryKey, to: name });
    }
    const item = (await service.listMedia(entry.companyId, entry.siteId)).find((media) => media.entryId === entry.id);
    if (!item) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    res.json(item);
  });

  router.delete(WEBSITE_MODULE_API_ROUTES.mediaEntry, async (req, res) => {
    const entry = await mediaEntryFor(req, res);
    if (!entry) return;
    const content = (await service.entryDetail(entry))?.content as { assetId?: unknown } | undefined;
    const usedBy = typeof content?.assetId === "string" && UUID_RE.test(content.assetId) ? await websiteMediaUses(db, entry, content.assetId) : [];
    if (usedBy.length > 0) {
      const names = usedBy.slice(0, 3).map((use) => use.title).join(", ");
      throw conflict(`This media is still used by ${names}${usedBy.length > 3 ? ` and ${usedBy.length - 3} more` : ""}. Take it off ${usedBy.length === 1 ? "that" : "those"} first.`, {
        code: "website_media_in_use", usedBy,
      });
    }
    await service.archiveEntry(entry);
    await log(req, entry.companyId, "website.media_deleted", "website_entry", entry.id, { siteId: entry.siteId, name: entry.entryKey });
    res.json({ entryId: entry.id });
  });

  // ---- redirects (GRE-4785): drafts like any entry; a person approves, and they go live with the next Publish ----

  async function redirectEntryFor(req: Request, res: Response) {
    const entry = await entryFor(req, res, "website:edit");
    if (!entry) return null;
    if (entry.collection !== "redirect" || entry.archivedAt) {
      res.status(404).json({ error: NOT_FOUND });
      return null;
    }
    return entry;
  }

  router.get(WEBSITE_MODULE_API_ROUTES.redirects, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    res.json(await redirects.list(site));
  });

  router.post(WEBSITE_MODULE_API_ROUTES.redirects, validate(websiteRedirectInputSchema), async (req, res) => {
    const site = await writableSiteFor(req, res);
    if (!site) return;
    const { redirect, created } = await redirects.create(site, req.body, actorOf(req));
    if (created) {
      await log(req, site.companyId, "website.redirect_created", "website_entry", redirect.entryId, {
        siteId: site.id, from: redirect.from, to: redirect.to, status: redirect.status,
      });
    }
    res.status(created ? 201 : 200).json(redirect);
  });

  router.patch(WEBSITE_MODULE_API_ROUTES.redirect, validate(saveWebsiteRedirectSchema), async (req, res) => {
    const entry = await redirectEntryFor(req, res);
    if (!entry) return;
    const site = (await service.getSite(entry.companyId, entry.siteId))!;
    const redirect = await redirects.update(site, entry, req.body, actorOf(req));
    await log(req, entry.companyId, "website.redirect_saved", "website_entry", entry.id, {
      siteId: entry.siteId, from: redirect.from, to: redirect.to, status: redirect.status,
    });
    res.json(redirect);
  });

  router.delete(WEBSITE_MODULE_API_ROUTES.redirect, async (req, res) => {
    const entry = await redirectEntryFor(req, res);
    if (!entry) return;
    await service.archiveEntry(entry);
    await log(req, entry.companyId, "website.redirect_deleted", "website_entry", entry.id, { siteId: entry.siteId });
    res.json({ entryId: entry.id });
  });

  // ---- review: submit (edit), approve and send back (people with Publish rights) ----

  const APPROVER = { agent: "agent.approve_refused" } as const;

  router.post(WEBSITE_MODULE_API_ROUTES.pageSubmit, async (req, res) => {
    const page = await pageFor(req, res, "website:edit");
    if (!page) return;
    const updated = await service.submitPage(page);
    await log(req, page.companyId, "website.page_submitted", "website_page", page.id, { siteId: page.siteId, title: page.title });
    const { doc } = await service.withDoc(updated);
    res.json(toWebsitePage(updated, doc));
  });

  router.post(WEBSITE_MODULE_API_ROUTES.pageApprove, async (req, res) => {
    const page = await pageFor(req, res, "website:publish", APPROVER);
    if (!page) return;
    const updated = await service.approvePage(page);
    await log(req, page.companyId, "website.page_approved", "website_page", page.id, { siteId: page.siteId, revisionId: updated.approvedRevisionId });
    const { doc } = await service.withDoc(updated);
    res.json(toWebsitePage(updated, doc));
  });

  router.post(WEBSITE_MODULE_API_ROUTES.pageSendBack, validate(sendBackWebsiteContentSchema), async (req, res) => {
    const page = await pageFor(req, res, "website:publish", APPROVER);
    if (!page) return;
    const updated = await service.sendBackPage(page);
    await log(req, page.companyId, "website.page_sent_back", "website_page", page.id, { siteId: page.siteId, note: req.body.note });
    const { doc } = await service.withDoc(updated);
    res.json(toWebsitePage(updated, doc));
  });

  // ---- bulk approve (GRE-4078): every item in review, or the chosen ones, in one click; nothing is published ----

  router.get(WEBSITE_MODULE_API_ROUTES.review, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    res.json(await service.listInReview(site.companyId, site.id));
  });

  router.post(WEBSITE_MODULE_API_ROUTES.reviewApprove, validate(approveWebsiteReviewSchema), async (req, res) => {
    const site = await siteFor(req, res, "website:publish", APPROVER);
    if (!site) return;
    const rows = await service.reviewRows(site.companyId, site.id, req.body);
    const result: WebsiteReviewApproveResult = { approvedPageIds: [], approvedEntryIds: [], skipped: [] };
    const NOT_IN_REVIEW = WEBSITE_MESSAGES["review.approve_not_in_review"];
    /** A refusal one approve would give (422) skips that item; anything else stops the run. */
    async function attempt(kind: "page" | "entry", id: string, title: string, work: () => Promise<boolean>) {
      try {
        if (!(await work())) result.skipped.push({ kind, id, title, reason: NOT_IN_REVIEW });
      } catch (err) {
        if (!(err instanceof HttpError) || err.status !== 422) throw err;
        result.skipped.push({ kind, id, title, reason: err.message });
      }
    }
    for (const page of rows.pages) {
      await attempt("page", page.id, page.title, async () => {
        const updated = await service.approvePageInReview(page);
        if (!updated) return false;
        // The same record a single approve makes.
        await log(req, page.companyId, "website.page_approved", "website_page", page.id, { siteId: page.siteId, revisionId: updated.approvedRevisionId });
        result.approvedPageIds.push(page.id);
        return true;
      });
    }
    for (const entry of rows.entries) {
      await attempt("entry", entry.id, `${entry.collection}/${entry.entryKey}`, async () => {
        if (entry.status === "review") {
          const detail = await service.entryDetail(entry);
          await assertEntryFields(entry.companyId, entry.collection, detail?.content);
        }
        const updated = await service.approveEntryInReview(entry);
        if (!updated) return false;
        await log(req, entry.companyId, "website.entry_approved", "website_entry", entry.id, { siteId: entry.siteId, revisionId: updated.approvedRevisionId });
        result.approvedEntryIds.push(entry.id);
        return true;
      });
    }
    await log(req, site.companyId, "website.review_bulk_approved", "website_site", site.id, {
      pages: result.approvedPageIds.length,
      entries: result.approvedEntryIds.length,
      skipped: result.skipped.length,
    });
    res.json(result);
  });

  // ---- entries ----

  router.get(WEBSITE_MODULE_API_ROUTES.entries, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    const collection = typeof req.query.collection === "string" ? req.query.collection : undefined;
    res.json(await service.listEntries(site.companyId, site.id, collection, req.query.includeArchived === "true"));
  });

  const CATALOGUE_IMPORT_COLLECTIONS = new Set(["vendor", "category", "product"]);
  router.post(WEBSITE_MODULE_API_ROUTES.entryImport, async (req, res) => {
    const site = await siteFor(req, res, "website:publish");
    if (!site) return;
    const rows = [
      ...publicImport.vendors.map((item) => ({ collection: "vendor", entryKey: item.id, content: { data: item } })),
      ...publicImport.categories.map((item) => ({ collection: "category", entryKey: item.id, content: { data: item } })),
      ...publicImport.products.map((item) => ({ collection: "product", entryKey: item.id, content: { data: item } })),
      ...publicImport.people.map((item, index) => ({ collection: "public-person", entryKey: `public-person-${index + 1}`, content: item })),
      ...publicImport.forms.map((item) => ({ collection: "form", entryKey: item.key, content: item })),
    ];
    const existing = new Map((await service.listEntries(site.companyId, site.id, undefined, true)).map((item) => [`${item.collection}:${item.entryKey}`, item]));
    let imported = 0;
    let updated = 0;
    for (const row of rows) {
      const current = existing.get(`${row.collection}:${row.entryKey}`);
      assertCollectionFields(row.collection, row.content);
      if (!current) {
        await service.createEntry(site.companyId, site.id, row, actorOf(req));
        imported++;
        continue;
      }
      // Re-running refreshes a catalogue entry nobody has edited since its import (still revision 1, not archived),
      // so stale prices and cut descriptions from an older snapshot are replaced. An entry a person edited is kept.
      if (!CATALOGUE_IMPORT_COLLECTIONS.has(row.collection) || current.archivedAt || current.latestRevisionNumber !== 1 || !current.latestRevisionId) continue;
      const entryRow = await service.getEntryRow(site.companyId, site.id, current.id);
      const detail = entryRow ? await service.entryDetail(entryRow) : null;
      if (!entryRow || !detail || JSON.stringify(detail.content) === JSON.stringify(row.content)) continue;
      const saved = await service.saveEntryRevision(entryRow, {
        content: row.content, baseRevisionId: current.latestRevisionId, changeSummary: `Refreshed from the ${publicImport.capturedAt} catalogue`, actor: actorOf(req),
      });
      if (saved.state === "saved") updated++;
    }
    const skipped = rows.length - imported - updated;
    await log(req, site.companyId, "website.public_drafts_imported", "website_site", site.id, { imported, updated, skipped, capturedAt: publicImport.capturedAt });
    res.json({ imported, updated, skipped, capturedAt: publicImport.capturedAt });
  });

  router.post(WEBSITE_MODULE_API_ROUTES.entries, validate(createWebsiteEntrySchema), async (req, res) => {
    const site = await writableSiteFor(req, res);
    if (!site) return;
    await assertEntryFields(site.companyId, req.body.collection, req.body.content);
    const entry = await service.createEntry(site.companyId, site.id, req.body, actorOf(req));
    await log(req, site.companyId, "website.entry_created", "website_entry", entry.id, { siteId: site.id, collection: entry.collection });
    res.status(201).json(entry);
  });

  async function entryFor(req: Request, res: Response, permission: WebsitePermission, refusal?: { agent?: WebsiteMessageKey }) {
    const site = permission === "website:edit" ? await writableSiteFor(req, res, refusal) : await siteFor(req, res, permission, refusal);
    if (!site) return null;
    const entry = await service.getEntryRow(site.companyId, site.id, req.params.entryId as string);
    if (!entry) {
      res.status(404).json({ error: NOT_FOUND });
      return null;
    }
    return entry;
  }

  router.get(WEBSITE_MODULE_API_ROUTES.entry, async (req, res) => {
    const entry = await entryFor(req, res, "website:view");
    if (!entry) return;
    const detail = await service.entryDetail(entry);
    if (!detail) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    res.json(detail);
  });

  router.patch(WEBSITE_MODULE_API_ROUTES.entry, validate(updateWebsiteEntrySchema), async (req, res) => {
    const entry = await entryFor(req, res, "website:edit");
    if (!entry) return;
    const updated = await service.updateEntry(entry, req.body);
    await log(req, entry.companyId, "website.entry_updated", "website_entry", entry.id, { siteId: entry.siteId, fields: Object.keys(req.body) });
    const { doc } = await service.withDoc(updated);
    res.json(toWebsiteEntry(updated, doc));
  });

  router.put(WEBSITE_MODULE_API_ROUTES.entryContent, validate(saveWebsiteContentSchema), async (req, res) => {
    const entry = await entryFor(req, res, "website:edit");
    if (!entry) return;
    if (entry.archivedAt) {
      sendSave(res, { state: "failed", code: "archived", message: "This entry is archived. Restore it before editing." });
      return;
    }
    await assertEntryFields(entry.companyId, entry.collection, req.body.content);
    const result = await service.saveEntryRevision(entry, {
      content: req.body.content,
      baseRevisionId: req.body.baseRevisionId,
      changeSummary: req.body.changeSummary,
      actor: actorOf(req),
    });
    if (result.state === "saved") {
      await log(req, entry.companyId, "website.entry_saved", "website_entry", entry.id, { siteId: entry.siteId, revisionNumber: result.revisionNumber });
    }
    sendSave(res, result);
  });

  router.post(WEBSITE_MODULE_API_ROUTES.entryArchive, async (req, res) => {
    const entry = await entryFor(req, res, "website:edit");
    if (!entry) return;
    const updated = await service.archiveEntry(entry);
    await log(req, entry.companyId, "website.entry_archived", "website_entry", entry.id, { siteId: entry.siteId });
    const { doc } = await service.withDoc(updated);
    res.json(toWebsiteEntry(updated, doc));
  });

  router.get(WEBSITE_MODULE_API_ROUTES.entryRevisions, async (req, res) => {
    const entry = await entryFor(req, res, "website:view");
    if (!entry) return;
    res.json(await service.store.listRevisions(entry.companyId, entry.documentId));
  });

  router.get(WEBSITE_MODULE_API_ROUTES.entryRevision, async (req, res) => {
    const entry = await entryFor(req, res, "website:view");
    if (!entry) return;
    const revisionId = req.params.revisionId as string;
    const revision = UUID_RE.test(revisionId) ? await service.store.readRevision(entry.companyId, entry.documentId, revisionId) : null;
    if (!revision) { res.status(404).json({ error: NOT_FOUND }); return; }
    res.json(revision);
  });

  // ---- releases: Publish, Retry, Rollback (GRE-2108) ----

  /**
   * Publish, Retry and Rollback are a signed-in person's click in GSAM only
   * (John, GRE-2053). Agents never hold website:publish, so they stop at the
   * permission check; a board API key is a script, not a click, so it is
   * refused here too.
   */
  function personClick(req: Request): WebsitePerson {
    const actor = req.actor;
    if (actor.type === "board" && actor.userId && (actor.source === "session" || actor.source === "local_implicit")) {
      return { userId: actor.userId };
    }
    throw new HttpError(403, "Only a person can publish, retry or roll back a website, by clicking in GSAM.", {
      code: "website_publish_person_only",
    });
  }

  async function releaseFor(req: Request, res: Response, permission: WebsitePermission) {
    const site = await siteFor(req, res, permission);
    if (!site) return null;
    const release = await publish.getRelease(site.companyId, site.id, req.params.releaseId as string);
    if (!release) {
      res.status(404).json({ error: NOT_FOUND });
      return null;
    }
    return { site, release };
  }

  router.get(WEBSITE_MODULE_API_ROUTES.releases, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    res.json((await publish.listReleases(site.companyId, site.id)).map(toWebsiteRelease));
  });

  router.post(WEBSITE_MODULE_API_ROUTES.releases, async (req, res) => {
    const site = await siteFor(req, res, "website:publish");
    if (!site) return;
    const person = personClick(req);
    const release = await publish.startPublish(site, person);
    await log(req, site.companyId, "website.publish_started", "website_release", release.id, { siteId: site.id, number: release.number });
    res.status(202).json(toWebsiteRelease(release));
  });

  router.get(WEBSITE_MODULE_API_ROUTES.release, async (req, res) => {
    const found = await releaseFor(req, res, "website:view");
    if (!found) return;
    res.json(toWebsiteRelease(found.release));
  });

  router.get(WEBSITE_MODULE_API_ROUTES.releaseRetry, async (req, res) => {
    const found = await releaseFor(req, res, "website:publish");
    if (!found) return;
    res.json((await publish.retryPlan(found.site, found.release)).plan);
  });

  router.post(WEBSITE_MODULE_API_ROUTES.releaseRetry, validate(websiteReleaseActionSchema), async (req, res) => {
    const found = await releaseFor(req, res, "website:publish");
    if (!found) return;
    const person = personClick(req);
    const { release, plan } = await publish.retry(found.site, found.release, person, req.body.confirmRebuild === true);
    await log(req, found.site.companyId, "website.release_retried", "website_release", release.id, { siteId: found.site.id, number: release.number, action: plan.action });
    res.status(202).json(toWebsiteRelease(release));
  });

  router.get(WEBSITE_MODULE_API_ROUTES.releaseRollback, async (req, res) => {
    const found = await releaseFor(req, res, "website:publish");
    if (!found) return;
    res.json((await publish.rollbackPlan(found.site, found.release)).plan);
  });

  router.post(WEBSITE_MODULE_API_ROUTES.releaseRollback, validate(websiteReleaseActionSchema), async (req, res) => {
    const found = await releaseFor(req, res, "website:publish");
    if (!found) return;
    const person = personClick(req);
    const { release, plan } = await publish.rollback(found.site, found.release, person, req.body.confirmRebuild === true);
    await log(req, found.site.companyId, "website.rollback_started", "website_release", release.id, {
      siteId: found.site.id,
      number: release.number,
      rollbackOf: found.release.number,
      action: plan.action,
    });
    res.status(202).json(toWebsiteRelease(release));
  });

  router.post(WEBSITE_MODULE_API_ROUTES.entrySubmit, async (req, res) => {
    const entry = await entryFor(req, res, "website:edit");
    if (!entry) return;
    const updated = await service.submitEntry(entry);
    await log(req, entry.companyId, "website.entry_submitted", "website_entry", entry.id, { siteId: entry.siteId, collection: entry.collection });
    const { doc } = await service.withDoc(updated);
    res.json(toWebsiteEntry(updated, doc));
  });

  router.post(WEBSITE_MODULE_API_ROUTES.entryApprove, async (req, res) => {
    const entry = await entryFor(req, res, "website:publish", APPROVER);
    if (!entry) return;
    const detail = await service.entryDetail(entry);
    await assertEntryFields(entry.companyId, entry.collection, detail?.content);
    const updated = await service.approveEntry(entry);
    await log(req, entry.companyId, "website.entry_approved", "website_entry", entry.id, { siteId: entry.siteId, revisionId: updated.approvedRevisionId });
    const { doc } = await service.withDoc(updated);
    res.json(toWebsiteEntry(updated, doc));
  });

  router.post(WEBSITE_MODULE_API_ROUTES.entrySendBack, validate(sendBackWebsiteContentSchema), async (req, res) => {
    const entry = await entryFor(req, res, "website:publish", APPROVER);
    if (!entry) return;
    const updated = await service.sendBackEntry(entry);
    await log(req, entry.companyId, "website.entry_sent_back", "website_entry", entry.id, { siteId: entry.siteId, note: req.body.note });
    const { doc } = await service.withDoc(updated);
    res.json(toWebsiteEntry(updated, doc));
  });

  // ---- Publish proposals (GRE-2109): agents and people without Publish rights propose; a person approves ----

  router.post(WEBSITE_MODULE_API_ROUTES.publishProposals, async (req, res) => {
    const site = await siteFor(req, res, "website:edit");
    if (!site) return;
    const { approval, created } = await publishApprovals.propose(site, actorOf(req));
    if (created) {
      await log(req, site.companyId, "approval.created", "approval", approval.id, { type: approval.type, siteId: site.id });
    }
    res.status(created ? 201 : 200).json(approval);
  });

  // ---- sitemap options (GRE-2111): agents propose, people approve ----

  router.get(WEBSITE_SITEMAP_API_ROUTES.options, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    res.json(await sitemap.list(site.companyId, site.id, req.query.includeArchived === "true"));
  });

  router.post(WEBSITE_SITEMAP_API_ROUTES.options, validate(createWebsiteSitemapOptionSchema), async (req, res) => {
    const site = await siteFor(req, res, "website:edit");
    if (!site) return;
    const row = await sitemap.create(site, req.body, actorOf(req));
    await log(req, site.companyId, "website.sitemap_option_created", "website_sitemap_option", row.id, { siteId: site.id, name: row.name });
    res.status(201).json(toWebsiteSitemapOption(row));
  });

  router.post(WEBSITE_SITEMAP_API_ROUTES.importOption, validate(importWebsiteSitemapOptionSchema), async (req, res) => {
    const site = await siteFor(req, res, "website:edit");
    if (!site) return;
    const tree = sitemapTreeFromImport(req.body);
    const parsed = websiteSitemapTreeSchema.safeParse(tree);
    if (!parsed.success) {
      throw unprocessable(parsed.error.issues[0]?.message ?? "The sitemap is not valid", {
        code: "website_sitemap_tree_invalid",
        problems: parsed.error.issues.map((issue) => issue.message),
      });
    }
    const row = await sitemap.create(site, { name: req.body.name, description: req.body.description ?? null, tree: parsed.data }, actorOf(req));
    await log(req, site.companyId, "website.sitemap_option_imported", "website_sitemap_option", row.id, { siteId: site.id, name: row.name, pages: tree.nodes.length });
    res.status(201).json(toWebsiteSitemapOption(row));
  });

  async function optionFor(req: Request, res: Response, permission: WebsitePermission) {
    const site = await siteFor(req, res, permission);
    if (!site) return null;
    const row = await sitemap.getRow(site.companyId, site.id, req.params.optionId as string);
    if (!row) {
      res.status(404).json({ error: NOT_FOUND });
      return null;
    }
    return { site, row };
  }

  router.get(WEBSITE_SITEMAP_API_ROUTES.option, async (req, res) => {
    const found = await optionFor(req, res, "website:view");
    if (!found) return;
    res.json(toWebsiteSitemapOption(found.row));
  });

  router.put(WEBSITE_SITEMAP_API_ROUTES.option, validate(updateWebsiteSitemapOptionSchema), async (req, res) => {
    const found = await optionFor(req, res, "website:edit");
    if (!found) return;
    const row = await sitemap.update(found.row, req.body);
    await log(req, found.site.companyId, "website.sitemap_option_updated", "website_sitemap_option", row.id, { siteId: found.site.id, fields: Object.keys(req.body) });
    res.json(toWebsiteSitemapOption(row));
  });

  router.post(WEBSITE_SITEMAP_API_ROUTES.archiveOption, async (req, res) => {
    const found = await optionFor(req, res, "website:edit");
    if (!found) return;
    const row = await sitemap.archive(found.row);
    await log(req, found.site.companyId, "website.sitemap_option_archived", "website_sitemap_option", row.id, { siteId: found.site.id });
    res.json(toWebsiteSitemapOption(row));
  });

  // Approving writes the site's pages and menus: website:publish, which agents can never hold.
  router.post(WEBSITE_SITEMAP_API_ROUTES.approveOption, async (req, res) => {
    const found = await optionFor(req, res, "website:publish");
    if (!found) return;
    const actor = actorOf(req);
    if (!actor.userId) throw new HttpError(403, "Only a person can approve a sitemap", { code: "website_sitemap_approve_people_only" });
    const result = await sitemap.approve(found.site, found.row, actor);
    await log(req, found.site.companyId, "website.sitemap_option_approved", "website_sitemap_option", found.row.id, { siteId: found.site.id, ...result.summary });
    res.json(result);
  });

  router.get(WEBSITE_SITEMAP_API_ROUTES.sitemapXml, async (req, res) => {
    const site = await siteFor(req, res, "website:view");
    if (!site) return;
    res.type("application/xml").send(await sitemap.sitemapXml(site));
  });

  return router;
}
