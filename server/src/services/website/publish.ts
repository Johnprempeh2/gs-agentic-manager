import { isWebsiteHtmlPage, WEBSITE_CHROME_COLLECTION, WEBSITE_CHROME_KEYS } from "@greatstone/shared";
import { createHash, randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { assets, documentRevisions, websiteEntry, websitePage, websiteRelease, websiteSite } from "@greatstone/db";
import type {
  WebsitePendingReason,
  WebsiteRelease,
  WebsiteReleaseActionPlan,
  WebsiteReleaseCheck,
  WebsiteReleaseDeploy,
  WebsiteReleaseKind,
  WebsiteReleaseStatus,
} from "@greatstone/shared";
import { PUBLIC_NETLIFY_SITE_ID, websiteCollectionDefinition, websitePageSeoSchema } from "@greatstone/shared";
import { conflict, forbidden, notFound, unprocessable } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { getStorageService } from "../../storage/index.js";
import { secretService } from "../secrets.js";
import { WEBSITE_MESSAGES } from "./messages.js";
import { websiteMediaExt } from "./media-file.js";
import { siteAssetOrigin } from "./live-page.js";
import type { SiteRow } from "./module.js";
import type { WebsitePublishStarter } from "./publish-approval.js";
import { checkWebsiteConnection, type WebsiteConnectionChecker } from "./connect-check.js";
import { createNetlifyPublishClient, type NetlifyDeploy, type WebsiteNetlifyClient } from "./netlify-publish-client.js";
import { STAGING_DOMAIN, STAGING_NETLIFY_SITE_ID } from "./deploy-changes.js";
import { pcStagingUrl } from "./pc-staging.js";

// Website Publish and rollback (GRE-2108; plan GRE-1831 rev 7 section 3.2;
// ADR GRE-1914 sections 4 and 5).
//
// Publish: build the release, run the checks, take the site's lease, upload
// new Blobs keys only, switch `current`, start ONE content-only rebuild, check
// the live pages and `/_release`, then mark Live. Anything that fails after the
// switch leaves the release Pending with a person-clicked Retry. Rollback takes
// the same path but restores the earlier Netlify deploy (0 credits) unless the
// engine changed or Netlify deleted that deploy, when it rebuilds.
//
// Only a person starts these. Every entry point takes a `WebsitePerson`; the
// routes build it only from a signed-in person's click (never an agent key, a
// board API key, a routine or a timer). "Approve and Publish" is that click
// too: the approver, never the agent that proposed it (GRE-2139). Startup
// recovery never builds, restores or verifies; it only marks rows so a person
// can Retry.

export type ReleaseRow = typeof websiteRelease.$inferSelect;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A person who clicked Publish, Retry or Rollback in GSAM. */
export interface WebsitePerson {
  userId: string;
}

/** The website_publish approval a Publish came from, and who proposed it. */
export interface WebsitePublishApprovalOrigin {
  approvalId: string;
  requestedByAgentId: string | null;
  requestedByUserId: string | null;
}

export interface FetchedPage {
  status: number;
  headers: Headers;
  body: string;
}

export interface WebsitePublishOptions {
  netlifyFor?: (site: SiteRow) => Promise<WebsiteNetlifyClient>;
  fetchPage?: (url: string) => Promise<FetchedPage>;
  readAsset?: (companyId: string, objectKey: string) => Promise<Buffer>;
  /** Runs the job after the route has answered. Tests pass a collector and await it. */
  runInBackground?: (job: () => Promise<void>) => void;
  timing?: Partial<PublishTiming>;
  checkConnection?: WebsiteConnectionChecker;
}

interface PublishTiming {
  leaseMs: number;
  leaseRenewMs: number;
  deployPollMs: number;
  deployTimeoutMs: number;
  /** An agent picks up the staging watch's task and builds: far longer than a Netlify build. */
  stagingDeployTimeoutMs: number;
  verifyRounds: number;
  verifyDelayMs: number;
}

const DEFAULT_TIMING: PublishTiming = {
  leaseMs: 10 * 60_000,
  leaseRenewMs: 60_000,
  deployPollMs: 5_000,
  // Measured rebuild: 36 s (GRE-1915). Five minutes leaves room for a slow queue.
  deployTimeoutMs: 5 * 60_000,
  stagingDeployTimeoutMs: 90 * 60_000,
  verifyRounds: 6,
  verifyDelayMs: 5_000,
};

/** The release file schema GSAM writes (task 0.3 contract). */
export const WEBSITE_RELEASE_SCHEMA = 1;
/** Release schema 2 (greatstone-website GRE-3776): pages carry `{ html, css }`, with shared chrome and one site stylesheet. */
export const WEBSITE_HTML_RELEASE_SCHEMA = 2;
const CURRENT_KEY = "current";
/** greatstone-home (greatstoneint.com): only the editor's Deploy reaches it. */
export { PUBLIC_NETLIFY_SITE_ID };
/**
 * Staging holds the edits (John, 7 Nov): the public site's record publishes its content releases to STAGING's
 * store and checks them on the staging site. Git builds are off there, so no build is started: the staging watch
 * hands the rebuild to the website team, and the job waits for that deploy. Only Deploy promotes code and
 * content to the public site (scripts/deploy-site.mjs deploy:prod).
 */
export function publishTarget<T extends Pick<SiteRow, "netlifySiteId" | "domain">>(site: T): T & { staged: boolean } {
  if (site.netlifySiteId !== PUBLIC_NETLIFY_SITE_ID) return { ...site, staged: false };
  return { ...site, netlifySiteId: STAGING_NETLIFY_SITE_ID, domain: STAGING_DOMAIN, staged: true };
}
/** A site with no linked repository: only an upload (greatstone-home's deploy:prod) deploys it (GRE-4485). */
export const UPLOAD_ONLY_SITE_MESSAGE = "This site is updated by upload, so a Publish cannot rebuild it. Ask your website team to send it with the weekly release.";
/** The website team's part of the upload-only refusal, under "Details". */
export const UPLOAD_ONLY_SITE_DETAILS = "Details: the site has no linked repository, so Netlify cannot build it. Deploy it with deploy:prod (scripts/deploy-site.mjs).";
/**
 * The backstop (John, 8 Nov: "I don't want to see this problem again"): a deploy GSAM asked for that has no deploy
 * id 5 minutes later is not coming. The release ends failed with this reason instead of waiting.
 */
export const STUCK_DEPLOY_REQUEST_MS = 5 * 60_000;
export const STUCK_DEPLOY_MESSAGE =
  "No deploy started within 5 minutes, so GSAM stopped waiting. Nothing changed on the live site. Publish again; if it stops here again, ask the website team to check the Netlify connection.";
export function isStuckDeployRequest(deploy: WebsiteReleaseDeploy | null, now = Date.now()) {
  return !!deploy && deploy.state === "requested" && !deploy.deployId && now - Date.parse(deploy.requestedAt) > STUCK_DEPLOY_REQUEST_MS;
}
const RELEASE_HEADER = "x-gsam-release";
const RELEASE_META_RE = /<meta[^>]+name=["']gsam-release["'][^>]*content=["']([^"']+)["']/i;
const RELEASE_META_REVERSED_RE = /<meta[^>]+content=["']([^"']+)["'][^>]*name=["']gsam-release["']/i;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function asDeploy(value: unknown): WebsiteReleaseDeploy | null {
  return value && typeof value === "object" ? (value as WebsiteReleaseDeploy) : null;
}

export function toWebsiteRelease(row: ReleaseRow): WebsiteRelease {
  return {
    id: row.id,
    companyId: row.companyId,
    siteId: row.siteId,
    number: row.number,
    kind: row.kind as WebsiteReleaseKind,
    rollbackOfReleaseId: row.rollbackOfReleaseId,
    status: row.status as WebsiteReleaseStatus,
    pendingReason: (row.pendingReason as WebsitePendingReason | null) ?? null,
    blobsKey: row.blobsKey,
    releaseSha256: row.releaseSha256,
    checks: (row.checks ?? []) as WebsiteReleaseCheck[],
    deploy: asDeploy(row.deploy),
    publishedByUserId: row.publishedByUserId,
    switchedAt: row.switchedAt?.toISOString() ?? null,
    liveAt: row.liveAt?.toISOString() ?? null,
    failedAt: row.failedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * The release number a live page reports: `x-gsam-release`, `<meta name="gsam-release">`
 * or `/_release` JSON. The site engine's `/_release` sends `{ number, releaseId, engine }`;
 * `{ release }` is the older shape.
 */
export function reportedRelease(page: FetchedPage): string | null {
  const header = page.headers.get(RELEASE_HEADER);
  if (header) return header.trim();
  const meta = page.body.match(RELEASE_META_RE) ?? page.body.match(RELEASE_META_REVERSED_RE);
  if (meta) return meta[1].trim();
  try {
    const json = JSON.parse(page.body) as { number?: unknown; release?: unknown };
    for (const value of [json?.number, json?.release]) {
      if (typeof value === "number" || typeof value === "string") return String(value);
    }
  } catch {
    // not JSON
  }
  return null;
}

/**
 * Publish refresh (John, 8 Nov): the site serves its current shared stylesheet and footer at
 * /_chrome.json (greatstone-website, written by its HTML export). When it answers, the release
 * takes them instead of GSAM's copy, so they cannot drift from the code. When it does not, the
 * release keeps GSAM's approved copy and the check says so; it never fails a Publish.
 */
export function applyChromeRefresh(chromeParts: Map<string, Record<string, unknown>>, fetched: FetchedPage | null): WebsiteReleaseCheck {
  const kept = (why: string): WebsiteReleaseCheck => ({ kind: "check", name: "chrome_refresh", ok: true, message: `Kept GSAM's shared stylesheet and footer: ${why}.` });
  if (!fetched) return kept("the site could not be reached");
  if (fetched.status !== 200) return kept(`the site has no /_chrome.json yet (HTTP ${fetched.status})`);
  let file: { version?: unknown; stylesheet?: unknown; footer?: { html?: unknown; css?: unknown } };
  try {
    file = JSON.parse(fetched.body);
  } catch {
    return kept("the site's /_chrome.json is not JSON");
  }
  if (file?.version !== 1 || typeof file.stylesheet !== "string" || !file.stylesheet || typeof file.footer?.html !== "string" || !file.footer.html) {
    return kept("the site's /_chrome.json is not version 1 with a stylesheet and footer");
  }
  chromeParts.set("stylesheet", { css: file.stylesheet });
  chromeParts.set("footer", { html: file.footer.html, css: typeof file.footer.css === "string" ? file.footer.css : "" });
  return { kind: "check", name: "chrome_refresh", ok: true, message: "Shared stylesheet and footer refreshed from the site's code." };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function sha256(body: string | Buffer) {
  return createHash("sha256").update(body).digest("hex");
}

async function streamToBuffer(stream: Readable) {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function defaultFetchPage(url: string): Promise<FetchedPage> {
  const res = await fetch(url, {
    redirect: "follow",
    cache: "no-store",
    headers: { "user-agent": "GSAM-website-publish-verify" },
    signal: AbortSignal.timeout(20_000),
  });
  return { status: res.status, headers: res.headers, body: await res.text() };
}

function defaultRunInBackground(job: () => Promise<void>) {
  void job().catch((err) => logger.error({ err }, "website publish job failed"));
}

export function websitePublishService(db: Db, options: WebsitePublishOptions = {}) {
  const timing: PublishTiming = { ...DEFAULT_TIMING, ...options.timing };
  const fetchPage = options.fetchPage ?? defaultFetchPage;
  const runInBackground = options.runInBackground ?? defaultRunInBackground;
  const secrets = secretService(db);

  async function defaultNetlifyFor(site: SiteRow): Promise<WebsiteNetlifyClient> {
    if (!site.netlifyTokenSecretId) throw unprocessable("This site has no Netlify token. Add it in the site settings first.", { code: "website_netlify_token_missing" });
    // Only the secret this site names, read for this company (ADR 4.4): its own pasted token or a company secret a
    // person with Publish rights chose for it. Read only; the job never rotates or deletes it, owned or shared.
    const token = await secrets.resolveSecretValue(site.companyId, site.netlifyTokenSecretId, "latest", {
      accessContext: {
        consumerType: "system",
        consumerId: `website-publish:${site.id}`,
        configPath: "netlify.token",
        actorType: "system",
      },
    });
    return createNetlifyPublishClient({ netlifySiteId: publishTarget(site).netlifySiteId, storeName: site.blobsStoreName, token });
  }
  const netlifyFor = options.netlifyFor ?? defaultNetlifyFor;
  const checkConnection = options.checkConnection ?? checkWebsiteConnection;

  /**
   * The site's engine may have moved on since its token was saved (GRE-4214): ask it again with the token it
   * already has, so a newer engine never needs a person to re-link the token. Keeps the stored value on any failure.
   */
  async function refreshReleaseSchema(site: SiteRow, needed: number): Promise<number> {
    if (site.releaseSchemaVersion >= needed || !site.netlifyTokenSecretId) return site.releaseSchemaVersion;
    try {
      const token = await secrets.resolveSecretValue(site.companyId, site.netlifyTokenSecretId, "latest", {
        accessContext: { consumerType: "system", consumerId: `website-publish:${site.id}`, configPath: "netlify.token", actorType: "system" },
      });
      const target = publishTarget(site);
      const result = await checkConnection({ netlifySiteId: target.netlifySiteId, domain: target.domain, token });
      if (!result.ok || result.releaseSchemaVersion <= site.releaseSchemaVersion) return site.releaseSchemaVersion;
      await db
        .update(websiteSite)
        .set({ engineVersion: result.engineVersion, releaseSchemaVersion: result.releaseSchemaVersion, updatedAt: new Date() })
        .where(eq(websiteSite.id, site.id));
      return result.releaseSchemaVersion;
    } catch (err) {
      logger.warn({ err, siteId: site.id }, "website publish: engine re-check failed");
      return site.releaseSchemaVersion;
    }
  }

  async function defaultReadAsset(companyId: string, objectKey: string) {
    const object = await getStorageService().getObject(companyId, objectKey);
    return streamToBuffer(object.stream);
  }
  const readAsset = options.readAsset ?? defaultReadAsset;

  // ---- rows ----

  async function getSite(companyId: string, siteId: string) {
    const [row] = await db.select().from(websiteSite).where(and(eq(websiteSite.companyId, companyId), eq(websiteSite.id, siteId)));
    return row ?? null;
  }

  async function getRelease(companyId: string, siteId: string, releaseId: string) {
    const [row] = await db
      .select()
      .from(websiteRelease)
      .where(and(eq(websiteRelease.companyId, companyId), eq(websiteRelease.siteId, siteId), eq(websiteRelease.id, releaseId)));
    return row ?? null;
  }

  async function listReleases(companyId: string, siteId: string) {
    return db
      .select()
      .from(websiteRelease)
      .where(and(eq(websiteRelease.companyId, companyId), eq(websiteRelease.siteId, siteId)))
      .orderBy(desc(websiteRelease.number));
  }

  async function updateRelease(release: Pick<ReleaseRow, "id" | "companyId">, patch: Partial<typeof websiteRelease.$inferInsert>) {
    const [row] = await db
      .update(websiteRelease)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(websiteRelease.companyId, release.companyId), eq(websiteRelease.id, release.id)))
      .returning();
    return row!;
  }

  async function nextNumber(tx: Tx, site: SiteRow) {
    const [row] = await tx
      .select({ max: sql<number>`coalesce(max(${websiteRelease.number}), 0)` })
      .from(websiteRelease)
      .where(and(eq(websiteRelease.companyId, site.companyId), eq(websiteRelease.siteId, site.id)));
    return Number(row?.max ?? 0) + 1;
  }

  // ---- lease and fence (ADR 4.3) ----

  /** Short transaction; `null` when another publish or rollback holds a live lease. */
  async function takeLease(tx: Tx, site: SiteRow, leaseId: string, kind: WebsiteReleaseKind): Promise<number | null> {
    const [row] = await tx
      .update(websiteSite)
      .set({
        publishLeaseId: leaseId,
        publishLeaseKind: kind,
        publishLeaseExpiresAt: sql`now() + ${`${timing.leaseMs} milliseconds`}::interval`,
        publishFence: sql`${websiteSite.publishFence} + 1`,
      })
      .where(
        and(
          eq(websiteSite.companyId, site.companyId),
          eq(websiteSite.id, site.id),
          or(isNull(websiteSite.publishLeaseId), sql`${websiteSite.publishLeaseExpiresAt} < now()`),
        ),
      )
      .returning({ fence: websiteSite.publishFence });
    return row ? Number(row.fence) : null;
  }

  async function busy(site: SiteRow): Promise<never> {
    const fresh = await getSite(site.companyId, site.id);
    throw conflict("A publish is running for this site. Wait for it to finish.", {
      code: "website_publish_running",
      runningReleaseId: fresh?.publishLeaseId ?? null,
      runningKind: fresh?.publishLeaseKind ?? null,
    });
  }

  async function renewLease(site: SiteRow, leaseId: string) {
    await db
      .update(websiteSite)
      .set({ publishLeaseExpiresAt: sql`now() + ${`${timing.leaseMs} milliseconds`}::interval` })
      .where(and(eq(websiteSite.companyId, site.companyId), eq(websiteSite.id, site.id), eq(websiteSite.publishLeaseId, leaseId)));
  }

  /** Releases the lease only if it is still ours: a stale job never frees a newer job's lease. */
  async function releaseLease(site: Pick<SiteRow, "companyId" | "id">, leaseId: string) {
    await db
      .update(websiteSite)
      .set({ publishLeaseId: null, publishLeaseKind: null, publishLeaseExpiresAt: null })
      .where(and(eq(websiteSite.companyId, site.companyId), eq(websiteSite.id, site.id), eq(websiteSite.publishLeaseId, leaseId)));
  }

  class LostLeaseError extends Error {
    constructor() {
      super("This job lost the site's publish lease to a newer publish or rollback.");
    }
  }

  /**
   * Runs `act` (a write to `current`, a build or a restore) only while this job
   * still holds its lease and fence, with the site row locked, so no other
   * job can take the lease and write in between.
   */
  async function fenced<T>(site: SiteRow, leaseId: string, fence: number, act: () => Promise<T>): Promise<T> {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .select({ leaseId: websiteSite.publishLeaseId, fence: websiteSite.publishFence, expiresAt: websiteSite.publishLeaseExpiresAt })
        .from(websiteSite)
        .where(and(eq(websiteSite.companyId, site.companyId), eq(websiteSite.id, site.id)))
        .for("update");
      if (!row || row.leaseId !== leaseId || Number(row.fence) !== fence || !row.expiresAt || row.expiresAt.getTime() < Date.now()) {
        throw new LostLeaseError();
      }
      return act();
    });
  }

  /** Keeps the lease alive while the job runs; the returned function stops it. */
  function keepLease(site: SiteRow, leaseId: string) {
    const timer = setInterval(() => {
      void renewLease(site, leaseId).catch((err) => logger.warn({ err, siteId: site.id }, "website publish lease renewal failed"));
    }, timing.leaseRenewMs);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  // ---- build and checks ----

  interface BuiltRelease {
    manifest: Record<string, unknown>;
    file: string;
    sha256: string;
    checks: WebsiteReleaseCheck[];
    media: Array<{ key: string; objectKey: string; contentType: string }>;
  }

  async function buildRelease(site: SiteRow, number: number): Promise<BuiltRelease> {
    const checks: WebsiteReleaseCheck[] = [];
    const pages = await db
      .select()
      .from(websitePage)
      .where(and(eq(websitePage.companyId, site.companyId), eq(websitePage.siteId, site.id), isNull(websitePage.archivedAt)))
      .orderBy(asc(websitePage.slug));
    const entries = await db
      .select()
      .from(websiteEntry)
      .where(and(eq(websiteEntry.companyId, site.companyId), eq(websiteEntry.siteId, site.id), isNull(websiteEntry.archivedAt)))
      .orderBy(asc(websiteEntry.collection), sql`${websiteEntry.sortOrder} asc nulls last`, asc(websiteEntry.entryKey));

    // The approved revision; a page with none keeps what is live now; a page with neither is not in the release.
    const releasedPages = pages.flatMap((page) => {
      const revisionId = page.approvedRevisionId ?? page.publishedRevisionId;
      return revisionId ? [{ page, revisionId }] : [];
    });
    const releasedEntries = entries.flatMap((entry) => {
      const revisionId = entry.approvedRevisionId ?? entry.publishedRevisionId;
      return revisionId ? [{ entry, revisionId }] : [];
    });

    const revisionIds = [...releasedPages.map((p) => p.revisionId), ...releasedEntries.map((e) => e.revisionId)];
    const revisions = revisionIds.length
      ? await db
          .select({ id: documentRevisions.id, body: documentRevisions.body })
          .from(documentRevisions)
          .where(and(eq(documentRevisions.companyId, site.companyId), inArray(documentRevisions.id, revisionIds)))
      : [];
    const bodyById = new Map(revisions.map((r) => [r.id, r.body]));
    const badJson: string[] = [];
    const parse = (id: string, label: string) => {
      const body = bodyById.get(id);
      if (body === undefined) {
        badJson.push(label);
        return null;
      }
      try {
        return JSON.parse(body) as unknown;
      } catch {
        badJson.push(label);
        return null;
      }
    };

    const pageFiles = releasedPages.map(({ page, revisionId }) => ({
      id: page.id,
      slug: page.slug,
      title: page.title,
      parentPageId: page.parentPageId,
      menu: page.menu,
      menuOrder: page.menuOrder,
      navOrder: page.navOrder,
      seo: page.seo ?? {},
      content: parse(revisionId, page.slug),
    }));

    const collections: Record<string, unknown[]> = {};
    const redirects: unknown[] = [];
    const mediaAssetIds: string[] = [];
    // Schema 2's shared parts are entries of the reserved _chrome collection, not a collection the site lists.
    const chromeParts = new Map<string, Record<string, unknown>>();
    for (const { entry, revisionId } of releasedEntries) {
      const fields = parse(revisionId, `${entry.collection}/${entry.entryKey}`);
      if (entry.collection === WEBSITE_CHROME_COLLECTION) {
        if (fields && typeof fields === "object") chromeParts.set(entry.entryKey, fields as Record<string, unknown>);
        continue;
      }
      const item = { id: entry.id, key: entry.entryKey, orgId: entry.orgId, sortOrder: entry.sortOrder, fields };
      const releaseKey = websiteCollectionDefinition(entry.collection)?.releaseKey ?? entry.collection;
      (collections[releaseKey] ??= []).push(item);
      if (entry.collection === "redirect") redirects.push(fields);
      if (entry.collection === "media" && fields && typeof (fields as { assetId?: unknown }).assetId === "string") {
        mediaAssetIds.push((fields as { assetId: string }).assetId);
      }
    }

    const mediaRows = mediaAssetIds.length
      ? await db
          .select({ id: assets.id, objectKey: assets.objectKey, contentType: assets.contentType, sha256: assets.sha256, originalFilename: assets.originalFilename })
          .from(assets)
          .where(and(eq(assets.companyId, site.companyId), inArray(assets.id, mediaAssetIds)))
      : [];
    const mediaById = new Map(mediaRows.map((row) => [row.id, row]));
    const media: Record<string, string> = {};
    const mediaUploads: BuiltRelease["media"] = [];
    const missingMedia: string[] = [];
    for (const assetId of new Set(mediaAssetIds)) {
      const row = mediaById.get(assetId);
      if (!row) {
        missingMedia.push(assetId);
        continue;
      }
      const key = `media/${row.sha256}.${websiteMediaExt(row)}`;
      media[assetId] = key;
      mediaUploads.push({ key, objectKey: row.objectKey, contentType: row.contentType });
    }

    // Hard checks before anything is uploaded. Broken links, SEO, accessibility
    // and voice checks join this list in Phase 3.6.
    // Every page HTML: schema 2. Any block page left: schema 1, which cannot carry HTML pages.
    const htmlPageCount = pageFiles.filter((file) => isWebsiteHtmlPage(file.content)).length;
    const schema = pageFiles.length > 0 && htmlPageCount === pageFiles.length ? WEBSITE_HTML_RELEASE_SCHEMA : WEBSITE_RELEASE_SCHEMA;
    const siteSchema = await refreshReleaseSchema(site, schema);
    checks.push(
      siteSchema >= schema
        ? { kind: "check", name: "release_schema", ok: true }
        : {
          kind: "check",
          name: "release_schema",
          ok: false,
          message: "This release does not match the site. Ask your website team to update the site.",
          details: `Details: release made for site version ${schema}, site runs ${siteSchema}.`,
        },
    );
    checks.push(
      pageFiles.length > 0
        ? { kind: "check", name: "has_pages", ok: true }
        : { kind: "check", name: "has_pages", ok: false, message: "No page is approved yet, so there is nothing to Publish." },
    );
    checks.push(
      badJson.length === 0
        ? { kind: "check", name: "content_json", ok: true }
        : { kind: "check", name: "content_json", ok: false, message: `These items have content that is not valid JSON: ${badJson.join(", ")}.` },
    );
    // Live-designed pages are HTML documents (plan revision 8); a site engine on release schema 1
    // only renders blocks, so they wait for the engine update (S2) instead of breaking the site.
    const blockPages = pageFiles.filter((file) => !isWebsiteHtmlPage(file.content)).map((file) => file.slug);
    checks.push(
      htmlPageCount === 0 || blockPages.length === 0
        ? { kind: "check", name: "html_pages", ok: true }
        : { kind: "check", name: "html_pages", ok: false, message: `Some pages are HTML and ${blockPages.join(", ")} ${blockPages.length === 1 ? "is" : "are"} still in the block format. A release is all one or the other: import or rebuild ${blockPages.length === 1 ? "it" : "them"} as HTML first.` },
    );
    if (schema === WEBSITE_HTML_RELEASE_SCHEMA) {
      // John, 8 Nov: the shared stylesheet and footer follow the site's code, not the copy taken at import.
      // A staged release follows staging's code, not the public site's older copy (GRE-5992).
      // Staging on the PC (6 Dec): it runs main, so its /_chrome.json is the code a Deploy straight to live ships.
      const target = publishTarget(site);
      const origin = target.staged ? (pcStagingUrl() ?? `https://${target.domain}`) : siteAssetOrigin(site.livePreviewUrl);
      const fetched = origin ? await fetchPage(`${origin}/_chrome.json`).catch(() => null) : null;
      checks.push({ ...applyChromeRefresh(chromeParts, fetched), ...(origin ? { details: `Details: read ${origin}/_chrome.json.` } : {}) });
      checks.push(
        typeof chromeParts.get("stylesheet")?.css === "string"
          ? { kind: "check", name: "site_chrome", ok: true }
          : { kind: "check", name: "site_chrome", ok: false, message: "The site's shared header, footer and stylesheet are not approved yet. Approve them in Collections first.", details: "Details: collection entry _chrome." },
      );
    }
    checks.push(
      missingMedia.length === 0
        ? { kind: "check", name: "media_assets", ok: true }
        : { kind: "check", name: "media_assets", ok: false, message: missingMedia.length === 1 ? "1 image is not in this company's files." : `${missingMedia.length} images are not in this company's files.` },
    );
    // Page SEO the engine would refuse (for example a malformed `faq`) fails here, before upload.
    const badSeo = releasedPages.flatMap(({ page }) => {
      const result = websitePageSeoSchema.safeParse(page.seo ?? {});
      if (result.success) return [];
      const issue = result.error.issues[0]!;
      return [`${page.slug} (seo.${issue.path.join(".")}: ${issue.message})`];
    });
    checks.push(
      badSeo.length === 0
        ? { kind: "check", name: "page_seo", ok: true }
        : { kind: "check", name: "page_seo", ok: false, message: `These pages have SEO the site cannot use: ${badSeo.join(", ")}.` },
    );
    const badPaths = site.checkPaths.filter((p) => typeof p !== "string" || !p.startsWith("/"));
    checks.push(
      site.checkPaths.length > 0 && badPaths.length === 0
        ? { kind: "check", name: "check_paths", ok: true }
        : { kind: "check", name: "check_paths", ok: false, message: "The site needs check pages (paths that start with /) before you can Publish." },
    );

    const theme = site.theme ?? {};
    const text = (value: unknown) => (typeof value === "string" ? value : "");
    const file = stableJson({
      schema,
      siteId: site.id,
      orgId: null,
      release: number,
      theme,
      ...(schema === WEBSITE_HTML_RELEASE_SCHEMA
        ? {
            stylesheet: text(chromeParts.get("stylesheet")?.css),
            chrome: Object.fromEntries(WEBSITE_CHROME_KEYS.map((key) => [key, { html: text(chromeParts.get(key)?.html), css: text(chromeParts.get(key)?.css) }])),
          }
        : {}),
      pages:
        schema === WEBSITE_HTML_RELEASE_SCHEMA
          ? pageFiles.map(({ content, ...rest }) => {
              const page = content as { html: string; css?: string };
              return { ...rest, html: page.html, css: page.css ?? "" };
            })
          : pageFiles,
      collections,
      redirects,
      media,
    });
    const manifest = {
      pages: releasedPages.map(({ page, revisionId }) => ({ pageId: page.id, revisionId })),
      entries: releasedEntries.map(({ entry, revisionId }) => ({ entryId: entry.id, revisionId })),
      themeHash: sha256(stableJson(theme)),
      mediaKeys: mediaUploads.map((m) => m.key),
    };
    return { manifest, file, sha256: sha256(file), checks, media: mediaUploads };
  }

  // ---- serve (build or restore) and verify ----

  /**
   * Refuses a Netlify build where none can run, before any release row or lease exists: a site with no linked
   * repository is deployed only by upload (GRE-4485). Staging is never asked to build (the staging watch hands
   * the rebuild over), so the public site's record is not refused. A failed read is not a "no": the build step
   * still ends Pending with Retry if Netlify refuses it.
   */
  async function assertCanBuild(site: SiteRow) {
    if (publishTarget(site).staged) return;
    let canBuild = true;
    try {
      canBuild = await (await netlifyFor(site)).hasBuildSettings();
    } catch (err) {
      logger.warn({ err, siteId: site.id }, "website publish could not read the site's Netlify build settings");
    }
    if (!canBuild) throw unprocessable(UPLOAD_ONLY_SITE_MESSAGE, { code: "website_netlify_build_unavailable", details: UPLOAD_ONLY_SITE_DETAILS });
  }

  function readDeploy(site: SiteRow, netlify: WebsiteNetlifyClient, deploy: WebsiteReleaseDeploy) {
    return deploy.deployId
      ? netlify.getDeploy(deploy.deployId)
      : netlify.findProductionDeploySince(new Date(deploy.requestedAt), { skipFailed: publishTarget(site).staged });
  }

  /**
   * What a deploy Netlify reports means for this release (GRE-4485). A deploy on another Netlify site is never
   * this release's: the wait ends failed, with the reason. On staging GSAM never starts the deploy it waits for,
   * so a failed or canceled one (a source deploy Netlify canceled, another deploy:staging) is not this release's
   * end: forget it and keep waiting for the next.
   */
  function nextDeploy(site: SiteRow, current: WebsiteReleaseDeploy, found: NetlifyDeploy): WebsiteReleaseDeploy {
    const target = publishTarget(site);
    if (found.siteId && found.siteId !== target.netlifySiteId) {
      return {
        ...current,
        deployId: found.id,
        commitRef: found.commitRef,
        state: "error",
        errorMessage: `Deploy ${found.id} is on Netlify site ${found.siteId}, not this release's site ${target.netlifySiteId}. GSAM does not wait on another site's deploy.`,
      };
    }
    if (target.staged && found.state === "error") return { ...current, deployId: null, commitRef: null, state: "requested", errorMessage: null };
    return { ...current, deployId: found.id, commitRef: found.commitRef, state: found.state, errorMessage: found.errorMessage };
  }

  async function waitForDeploy(site: SiteRow, release: ReleaseRow, netlify: WebsiteNetlifyClient, deploy: WebsiteReleaseDeploy): Promise<ReleaseRow> {
    const timeoutMs = publishTarget(site).staged ? timing.stagingDeployTimeoutMs : timing.deployTimeoutMs;
    const started = Date.now();
    let current = deploy;
    let row = release;
    for (;;) {
      let found: NetlifyDeploy | null = null;
      try {
        found = await readDeploy(site, netlify, current);
      } catch (err) {
        logger.warn({ err, releaseId: release.id }, "website publish could not read the Netlify deploy; trying again");
      }
      if (found) {
        const next = nextDeploy(site, current, found);
        if (stableJson(next) !== stableJson(current)) row = await updateRelease(row, { deploy: next as unknown as Record<string, unknown> });
        current = next;
        if (current.state === "ready" || current.state === "error") return row;
      }
      if (isStuckDeployRequest(current)) {
        current = { ...current, state: "error", errorMessage: STUCK_DEPLOY_MESSAGE };
        return updateRelease(row, { deploy: current as unknown as Record<string, unknown> });
      }
      if (Date.now() - started >= timeoutMs) return row;
      await sleep(timing.deployPollMs);
    }
  }

  async function expectedReleaseNumber(release: ReleaseRow) {
    if (release.kind !== "rollback" || !release.rollbackOfReleaseId) return release.number;
    const target = await getRelease(release.companyId, release.siteId, release.rollbackOfReleaseId);
    return target?.number ?? release.number;
  }

  async function verify(site: SiteRow, expected: number) {
    const paths = [...site.checkPaths, "/_release"];
    let results: WebsiteReleaseCheck[] = [];
    for (let round = 0; round < timing.verifyRounds; round += 1) {
      if (round > 0) await sleep(timing.verifyDelayMs);
      results = await Promise.all(
        paths.map(async (path): Promise<WebsiteReleaseCheck> => {
          try {
            const page = await fetchPage(`https://${publishTarget(site).domain}${path}`);
            const seen = reportedRelease(page);
            if (page.status >= 400) return { kind: "verify", name: path, ok: false, message: `${path} answered ${page.status}.` };
            if (seen !== String(expected)) return { kind: "verify", name: path, ok: false, message: `${path} shows release ${seen ?? "unknown"}, not ${expected}.` };
            return { kind: "verify", name: path, ok: true };
          } catch {
            return { kind: "verify", name: path, ok: false, message: `${path} did not answer.` };
          }
        }),
      );
      if (results.every((r) => r.ok)) return { ok: true, results };
    }
    return { ok: false, results };
  }

  /** One transaction: this release Live, the old Live superseded, pages and entries marked published. */
  async function goLive(site: SiteRow, release: ReleaseRow, checks: WebsiteReleaseCheck[]) {
    const manifest = release.manifest as { pages?: Array<{ pageId: string; revisionId: string }>; entries?: Array<{ entryId: string; revisionId: string }> };
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx
        .update(websiteRelease)
        .set({ status: "superseded", updatedAt: now })
        .where(
          and(
            eq(websiteRelease.companyId, site.companyId),
            eq(websiteRelease.siteId, site.id),
            ne(websiteRelease.id, release.id),
            inArray(websiteRelease.status, ["live", "pending", "switched", "staged"]),
          ),
        );
      await tx
        .update(websiteRelease)
        .set({ status: "live", liveAt: now, pendingReason: null, checks, updatedAt: now })
        .where(and(eq(websiteRelease.companyId, site.companyId), eq(websiteRelease.id, release.id)));
      await tx.update(websiteSite).set({ liveReleaseId: release.id, updatedAt: now }).where(and(eq(websiteSite.companyId, site.companyId), eq(websiteSite.id, site.id)));

      const pageRevs = manifest.pages ?? [];
      const entryRevs = manifest.entries ?? [];
      await tx
        .update(websitePage)
        .set({ publishedRevisionId: null, updatedAt: now })
        .where(and(eq(websitePage.companyId, site.companyId), eq(websitePage.siteId, site.id)));
      for (const { pageId, revisionId } of pageRevs) {
        await tx
          .update(websitePage)
          .set({
            publishedRevisionId: revisionId,
            // Only a page still approved at the revision we shipped becomes published; newer edits keep their status.
            status: sql`case when ${websitePage.status} = 'approved' and ${websitePage.approvedRevisionId} = ${revisionId} then 'published' else ${websitePage.status} end`,
            updatedAt: now,
          })
          .where(and(eq(websitePage.companyId, site.companyId), eq(websitePage.siteId, site.id), eq(websitePage.id, pageId)));
      }
      await tx
        .update(websiteEntry)
        .set({ publishedRevisionId: null, updatedAt: now })
        .where(and(eq(websiteEntry.companyId, site.companyId), eq(websiteEntry.siteId, site.id)));
      for (const { entryId, revisionId } of entryRevs) {
        await tx
          .update(websiteEntry)
          .set({
            publishedRevisionId: revisionId,
            status: sql`case when ${websiteEntry.status} = 'approved' and ${websiteEntry.approvedRevisionId} = ${revisionId} then 'published' else ${websiteEntry.status} end`,
            updatedAt: now,
          })
          .where(and(eq(websiteEntry.companyId, site.companyId), eq(websiteEntry.siteId, site.id), eq(websiteEntry.id, entryId)));
      }
    });
  }

  async function pending(release: ReleaseRow, reason: WebsitePendingReason, checks?: WebsiteReleaseCheck[]) {
    return updateRelease(release, { status: "pending", pendingReason: reason, ...(checks ? { checks } : {}) });
  }

  /**
   * After the switch: make Netlify serve the release (`build`, `restore`, or
   * `verify` = wait for the deploy already made), then check the live pages.
   * Ends Live or Pending, never with no next step.
   */
  async function serveAndVerify(input: {
    site: SiteRow;
    release: ReleaseRow;
    leaseId: string;
    fence: number;
    action: WebsiteReleaseActionPlan["action"];
    restoreDeployId?: string | null;
  }) {
    const { site, leaseId, fence } = input;
    let release = input.release;
    const netlify = await netlifyFor(site);
    const priorChecks = ((release.checks ?? []) as WebsiteReleaseCheck[]).filter((c) => c.kind === "check");

    // Staging holds the edits (John, 8 Nov): the content release is in staging's store and the staging watch hands
    // the rebuild over. Publish ends here as "Saved to staging"; it never waits on a deploy. Deploy takes it live.
    if (input.action === "build" && publishTarget(site).staged) {
      return updateRelease(release, { status: "staged", pendingReason: null, deploy: null });
    }
    if (input.action === "build") {
      // Record the request before the call: after a crash, Retry finds this build instead of starting a second one.
      let deploy: WebsiteReleaseDeploy = { method: "build", requestedAt: new Date().toISOString(), deployId: null, commitRef: null, state: "requested" };
      release = await updateRelease(release, { deploy: deploy as unknown as Record<string, unknown> });
      // Staging: no build call (Git builds are off). The staging watch sees this request and hands the rebuild over.
      if (!publishTarget(site).staged) {
        const started = await fenced(site, leaseId, fence, () => netlify.startBuild());
        deploy = { ...deploy, deployId: started.deployId, state: "building" };
        release = await updateRelease(release, { deploy: deploy as unknown as Record<string, unknown> });
      }
    } else if (input.action === "restore") {
      const deployId = input.restoreDeployId;
      if (!deployId) throw new Error("restore needs a deploy id");
      const requestedAt = new Date().toISOString();
      const restored = await fenced(site, leaseId, fence, () => netlify.restoreDeploy(deployId));
      const deploy: WebsiteReleaseDeploy = { method: "restore", requestedAt, deployId: restored.id, commitRef: restored.commitRef, state: restored.state };
      release = await updateRelease(release, { deploy: deploy as unknown as Record<string, unknown> });
    }

    const deploy = asDeploy(release.deploy);
    if (!deploy) return pending(release, "build_not_started");
    if (deploy.state !== "ready") {
      release = await waitForDeploy(site, release, netlify, deploy);
      const after = asDeploy(release.deploy);
      if (after?.state === "error" && after.errorMessage === STUCK_DEPLOY_MESSAGE) return updateRelease(release, { status: "failed", failedAt: new Date(), pendingReason: null });
      if (after?.state === "error") return pending(release, "build_failed");
      if (after?.state !== "ready") return pending(release, "build_timeout");
    }

    const expected = await expectedReleaseNumber(release);
    const result = await verify(site, expected);
    const checks = [...priorChecks, ...result.results];
    if (!result.ok) return pending(release, "verify_failed", checks);
    await goLive(site, release, checks);
    return (await getRelease(release.companyId, release.siteId, release.id))!;
  }

  // ---- the publish job ----

  async function writeCurrent(site: SiteRow, netlify: WebsiteNetlifyClient, leaseId: string, fence: number, target: { number: number; blobsKey: string; sha256: string }) {
    const current = {
      schema: 1,
      release: target.number,
      key: target.blobsKey,
      sha256: target.sha256,
      switchedAt: new Date().toISOString(),
      fence,
    };
    await fenced(site, leaseId, fence, () => netlify.putBlob(CURRENT_KEY, JSON.stringify(current), "application/json"));
  }

  /** At the switch, an older Pending release can no longer go live. */
  async function supersedeOtherPending(site: SiteRow, releaseId: string) {
    await db
      .update(websiteRelease)
      .set({ status: "superseded", updatedAt: new Date() })
      .where(
        and(
          eq(websiteRelease.companyId, site.companyId),
          eq(websiteRelease.siteId, site.id),
          ne(websiteRelease.id, releaseId),
          inArray(websiteRelease.status, ["pending", "switched", "staged", "sent_live"]),
        ),
      );
  }

  async function runPublish(site: SiteRow, releaseId: string, fence: number) {
    const stop = keepLease(site, releaseId);
    let release = (await getRelease(site.companyId, site.id, releaseId))!;
    try {
      let netlify: WebsiteNetlifyClient;
      try {
        const built = await buildRelease(site, release.number);
        release = await updateRelease(release, { manifest: built.manifest, checks: built.checks, releaseSha256: built.sha256 });
        if (built.checks.some((c) => !c.ok)) {
          await updateRelease(release, { status: "checks_failed", failedAt: new Date() });
          return;
        }
        release = await updateRelease(release, { status: "uploading" });
        netlify = await netlifyFor(site);
        // New keys only: media by content hash, then the release file. A half-done upload changes nothing.
        for (const item of built.media) {
          if (await netlify.blobExists(item.key)) continue;
          await netlify.putBlob(item.key, await readAsset(site.companyId, item.objectKey), item.contentType);
        }
        const blobsKey = `releases/${release.number}.json`;
        if (!(await netlify.blobExists(blobsKey))) await netlify.putBlob(blobsKey, built.file, "application/json");
        await writeCurrent(site, netlify, releaseId, fence, { number: release.number, blobsKey, sha256: built.sha256 });
        release = await updateRelease(release, { status: "switched", blobsKey, switchedAt: new Date() });
        await supersedeOtherPending(site, releaseId);
      } catch (err) {
        // Before the switch nothing live changed; the person publishes again.
        logger.warn({ err, releaseId }, "website publish failed before the switch");
        await updateRelease(release, { status: "failed", failedAt: new Date(), pendingReason: null });
        return;
      }
      await afterSwitch(site, release, releaseId, fence, "build");
    } finally {
      stop();
      await releaseLease(site, releaseId);
    }
  }

  /** After `current` moved, every error ends Pending (with Retry), except a lost lease, which ends failed. */
  async function afterSwitch(site: SiteRow, release: ReleaseRow, leaseId: string, fence: number, action: WebsiteReleaseActionPlan["action"], restoreDeployId?: string | null) {
    try {
      await serveAndVerify({ site, release, leaseId, fence, action, restoreDeployId });
    } catch (err) {
      const fresh = (await getRelease(release.companyId, release.siteId, release.id)) ?? release;
      if (err instanceof LostLeaseError) {
        logger.warn({ releaseId: release.id }, "website publish job lost its lease; stopping");
        await updateRelease(fresh, { status: "failed", failedAt: new Date() });
        return;
      }
      logger.warn({ err, releaseId: release.id }, "website publish could not finish after the switch");
      const deploy = asDeploy(fresh.deploy);
      await pending(fresh, deploy?.state === "ready" ? "verify_failed" : deploy ? "build_failed" : "build_not_started");
    }
  }

  // ---- entry points (a person's click only) ----

  /**
   * `fromApproval`: "Approve and Publish" (GRE-2139). The approver is `person`;
   * the proposer (often an agent) is recorded as the requester, never the publisher.
   */
  async function startPublish(site: SiteRow, person: WebsitePerson, fromApproval?: WebsitePublishApprovalOrigin) {
    if (!site.netlifyTokenSecretId) throw unprocessable("This site has no Netlify token. Add it in the site settings first.", { code: "website_netlify_token_missing" });
    if (site.archivedAt) throw unprocessable("This site is archived.", { code: "website_site_archived" });
    await assertCanBuild(site);
    const releaseId = randomUUID();
    const started = await db.transaction(async (tx) => {
      const fence = await takeLease(tx, site, releaseId, "publish");
      if (fence === null) return null;
      const number = await nextNumber(tx, site);
      const [row] = await tx
        .insert(websiteRelease)
        .values({
          id: releaseId,
          companyId: site.companyId,
          siteId: site.id,
          number,
          kind: "publish",
          manifest: {},
          status: "building",
          approvalId: fromApproval?.approvalId ?? null,
          requestedByAgentId: fromApproval ? fromApproval.requestedByAgentId : null,
          requestedByUserId: fromApproval ? fromApproval.requestedByUserId : person.userId,
          publishedByUserId: person.userId,
        })
        .returning();
      return { row: row!, fence };
    });
    if (!started) return busy(site);
    runInBackground(() => runPublish(site, releaseId, started.fence));
    return started.row;
  }

  /**
   * Deploy straight to live (John, 13 Nov): the approved content as a new content release, uploaded beside staging's
   * releases (media by hash, then `releases/<n>.json`) WITHOUT moving staging's `current`, so staging neither serves
   * nor rebuilds it. The direct ticket names it; the website's deploy-site.mjs promotes it to the public site. Runs
   * under the publish lease, start to finish, and answers with the number and sha256 the ticket signs.
   */
  async function stageForLive(site: SiteRow, person: WebsitePerson) {
    if (!publishTarget(site).staged) throw conflict("Deploy straight to live is only for greatstoneint.com.", { code: "website_deploy_wrong_site" });
    if (!site.netlifyTokenSecretId) throw unprocessable("This site has no Netlify token. Add it in the site settings first.", { code: "website_netlify_token_missing" });
    const releaseId = randomUUID();
    const started = await db.transaction(async (tx) => {
      const fence = await takeLease(tx, site, releaseId, "publish");
      if (fence === null) return null;
      const number = await nextNumber(tx, site);
      const [row] = await tx.insert(websiteRelease).values({
        id: releaseId, companyId: site.companyId, siteId: site.id, number, kind: "publish", manifest: {}, status: "building",
        requestedByUserId: person.userId, publishedByUserId: person.userId,
      }).returning();
      return row!;
    });
    if (!started) return busy(site);
    let release = started;
    try {
      const built = await buildRelease(site, release.number);
      release = await updateRelease(release, { manifest: built.manifest, checks: built.checks, releaseSha256: built.sha256 });
      const failedChecks = built.checks.filter((c) => !c.ok);
      if (failedChecks.length) {
        release = await updateRelease(release, { status: "checks_failed", failedAt: new Date() });
        throw unprocessable(`Nothing was deployed: ${failedChecks.map((c) => c.message).join(" ")}`, { code: "website_release_checks_failed" });
      }
      release = await updateRelease(release, { status: "uploading" });
      const netlify = await netlifyFor(site);
      for (const item of built.media) {
        if (await netlify.blobExists(item.key)) continue;
        await netlify.putBlob(item.key, await readAsset(site.companyId, item.objectKey), item.contentType);
      }
      const blobsKey = `releases/${release.number}.json`;
      if (!(await netlify.blobExists(blobsKey))) await netlify.putBlob(blobsKey, built.file, "application/json");
      release = await updateRelease(release, { status: "sent_live", blobsKey });
      return { id: release.id, number: release.number, sha256: built.sha256 };
    } catch (err) {
      if (release.status !== "checks_failed") await updateRelease(release, { status: "failed", failedAt: new Date(), pendingReason: null }).catch(() => undefined);
      throw err;
    } finally {
      await releaseLease(site, releaseId);
    }
  }

  /** Reads the deploy's latest state from Netlify (a build may have finished since). */
  async function refreshDeploy(site: SiteRow, release: ReleaseRow) {
    const deploy = asDeploy(release.deploy);
    if (!deploy || deploy.state === "ready" || deploy.state === "error") return release;
    const found = await readDeploy(site, await netlifyFor(site), deploy);
    if (!found) return release;
    const next = nextDeploy(site, deploy, found);
    if (stableJson(next) === stableJson(deploy)) return release;
    return updateRelease(release, { deploy: next as unknown as Record<string, unknown> });
  }

  /** Retry case A (the build worked: check again, free) or case B (the build failed: one new build, about 15 credits). */
  async function retryPlan(site: SiteRow, release: ReleaseRow): Promise<{ plan: WebsiteReleaseActionPlan; release: ReleaseRow }> {
    if (release.status !== "pending") throw conflict("Only a Pending release can be retried.", { code: "website_release_not_pending", status: release.status });
    const fresh = await refreshDeploy(site, release);
    const deploy = asDeploy(fresh.deploy);
    if (deploy && deploy.state !== "error" && (deploy.deployId || deploy.state === "ready" || (publishTarget(site).staged && deploy.state === "requested"))) {
      return { release: fresh, plan: { action: "verify", costsCredits: false, reason: deploy.state === "ready" ? "The rebuild worked. Retry checks the live pages again." : "The rebuild is still running. Retry waits for it, then checks the live pages." } };
    }
    return {
      release: fresh,
      plan: { action: "build", costsCredits: true, reason: deploy ? "The rebuild failed. Retry starts one new rebuild." : "The rebuild did not start. Retry starts it." },
    };
  }

  async function retry(site: SiteRow, release: ReleaseRow, person: WebsitePerson, confirmRebuild: boolean) {
    const { plan, release: fresh } = await retryPlan(site, release);
    if (plan.action === "build") await assertCanBuild(site);
    if (plan.costsCredits && !confirmRebuild) {
      throw conflict("Retry would start a new rebuild (about 15 credits). Confirm the rebuild to go on.", { code: "website_rebuild_needs_confirm", plan });
    }
    const fence = await db.transaction((tx) => takeLease(tx, site, fresh.id, fresh.kind as WebsiteReleaseKind));
    if (fence === null) return busy(site);
    const row = await updateRelease(fresh, { publishedByUserId: fresh.publishedByUserId ?? person.userId });
    runInBackground(async () => {
      const stop = keepLease(site, fresh.id);
      try {
        await afterSwitch(site, row, fresh.id, fence, plan.action);
      } finally {
        stop();
        await releaseLease(site, fresh.id);
      }
    });
    return { release: row, plan };
  }

  /** The release a rollback can go back to: once Live, with its file in Blobs. */
  async function assertRollbackTarget(site: SiteRow, target: ReleaseRow) {
    if (!target.liveAt || !target.blobsKey || !target.releaseSha256) {
      throw conflict("Only a release that was Live can be brought back.", { code: "website_rollback_target_invalid" });
    }
    if (target.id === site.liveReleaseId) {
      const [newer] = await db
        .select({ id: websiteRelease.id })
        .from(websiteRelease)
        .where(and(eq(websiteRelease.companyId, site.companyId), eq(websiteRelease.siteId, site.id), inArray(websiteRelease.status, ["pending", "switched"])))
        .limit(1);
      if (!newer) throw conflict("This release is already Live.", { code: "website_rollback_target_live" });
    }
  }

  /** Restore the earlier deploy (0 credits) unless the engine changed since or Netlify deleted it. */
  async function rollbackPlan(site: SiteRow, target: ReleaseRow): Promise<{ plan: WebsiteReleaseActionPlan; restoreDeployId: string | null }> {
    await assertRollbackTarget(site, target);
    const deploy = asDeploy(target.deploy);
    const rebuild = (reason: string) => ({ plan: { action: "build" as const, costsCredits: true, reason }, restoreDeployId: null });
    if (!deploy?.deployId || deploy.state !== "ready") return rebuild("GSAM has no finished deploy for that release, so it must rebuild it.");
    const netlify = await netlifyFor(site);
    const kept = await netlify.getDeploy(deploy.deployId);
    if (!kept || kept.state !== "ready") return rebuild("Netlify no longer keeps that deploy, so GSAM must rebuild it.");
    const live = await netlify.publishedDeploy();
    const keptCommit = kept.commitRef ?? deploy.commitRef;
    if (!live?.commitRef || !keptCommit || live.commitRef !== keptCommit) {
      return rebuild("The site's code changed since that release. Putting the old deploy back would undo code fixes, so GSAM rebuilds it with today's code.");
    }
    return { plan: { action: "restore", costsCredits: false, reason: "GSAM puts that release's deploy back. This takes a few seconds and uses no credits." }, restoreDeployId: kept.id };
  }

  async function rollback(site: SiteRow, target: ReleaseRow, person: WebsitePerson, confirmRebuild: boolean) {
    const { plan, restoreDeployId } = await rollbackPlan(site, target);
    if (plan.action === "build") await assertCanBuild(site);
    if (plan.costsCredits && !confirmRebuild) {
      throw conflict("This rollback needs a rebuild (about 15 credits). Confirm the rebuild to go on.", { code: "website_rebuild_needs_confirm", plan });
    }
    const netlify = await netlifyFor(site);
    // The release file is kept for ever; this guards the case it is not.
    if (!(await netlify.blobExists(target.blobsKey!))) {
      throw conflict(`GSAM cannot find the file for release ${target.number}, so it cannot bring it back.`, { code: "website_rollback_file_missing" });
    }
    const releaseId = randomUUID();
    const started = await db.transaction(async (tx) => {
      const fence = await takeLease(tx, site, releaseId, "rollback");
      if (fence === null) return null;
      const number = await nextNumber(tx, site);
      const [row] = await tx
        .insert(websiteRelease)
        .values({
          id: releaseId,
          companyId: site.companyId,
          siteId: site.id,
          number,
          kind: "rollback",
          rollbackOfReleaseId: target.id,
          manifest: target.manifest,
          blobsKey: target.blobsKey,
          releaseSha256: target.releaseSha256,
          status: "building",
          requestedByUserId: person.userId,
          publishedByUserId: person.userId,
        })
        .returning();
      return { row: row!, fence };
    });
    if (!started) return busy(site);

    runInBackground(async () => {
      const stop = keepLease(site, releaseId);
      let release = started.row;
      try {
        try {
          await writeCurrent(site, netlify, releaseId, started.fence, { number: target.number, blobsKey: target.blobsKey!, sha256: target.releaseSha256! });
        } catch (err) {
          logger.warn({ err, releaseId }, "website rollback could not switch current");
          await updateRelease(release, { status: "failed", failedAt: new Date() });
          return;
        }
        release = await updateRelease(release, { status: "switched", switchedAt: new Date() });
        await supersedeOtherPending(site, releaseId);
        await afterSwitch(site, release, releaseId, started.fence, plan.action, restoreDeployId);
      } finally {
        stop();
        await releaseLease(site, releaseId);
      }
    });
    return { release: started.row, plan };
  }

  /**
   * ADR 4.2, on server start: nothing is rebuilt, restored or checked here.
   * `building`/`uploading` → failed (nothing live changed); `switched` →
   * Pending "server restarted" so a person can Retry; their leases are freed.
   */
  async function recoverOnStartup(input: { untouchedSince?: Date } = {}) {
    // The listener is up before this runs, so only rows the previous process
    // last wrote are recovered; a Publish clicked since boot is left alone.
    const untouchedSince = input.untouchedSince ?? new Date(Date.now() - process.uptime() * 1000);
    const rows = await db
      .select()
      .from(websiteRelease)
      .where(
        and(
          inArray(websiteRelease.status, ["building", "uploading", "switched", "pending"]),
          sql`${websiteRelease.updatedAt} < ${untouchedSince.toISOString()}::timestamptz`,
        ),
      );
    let failed = 0;
    let pendingCount = 0;
    for (const row of rows) {
      if (row.status === "building" || row.status === "uploading") {
        await updateRelease(row, { status: "failed", failedAt: new Date() });
        failed += 1;
      } else if (row.status === "switched") {
        await updateRelease(row, { status: "pending", pendingReason: "server_restarted" });
        pendingCount += 1;
      }
      await releaseLease({ companyId: row.companyId, id: row.siteId }, row.id);
    }
    return { failed, pending: pendingCount };
  }

  /**
   * The backstop sweep: a release still waiting on a deploy request with no deploy id after 5 minutes. On the
   * public site's record (staged) the content is in staging's store, so it ends "Saved to staging"; anywhere
   * else it ends failed with the reason. Never calls Netlify.
   */
  async function expireStuckReleases(now = Date.now()) {
    const rows = await db
      .select({ release: websiteRelease, netlifySiteId: websiteSite.netlifySiteId, domain: websiteSite.domain })
      .from(websiteRelease)
      .innerJoin(websiteSite, and(eq(websiteSite.companyId, websiteRelease.companyId), eq(websiteSite.id, websiteRelease.siteId)))
      .where(inArray(websiteRelease.status, ["switched", "pending"]));
    let staged = 0;
    let failed = 0;
    for (const { release, netlifySiteId, domain } of rows) {
      const deploy = asDeploy(release.deploy);
      if (!isStuckDeployRequest(deploy, now)) continue;
      if (publishTarget({ netlifySiteId, domain }).staged && release.kind === "publish") {
        await updateRelease(release, { status: "staged", pendingReason: null, deploy: null });
        staged += 1;
      } else {
        const ended = { ...deploy!, state: "error", errorMessage: STUCK_DEPLOY_MESSAGE };
        await updateRelease(release, { status: "failed", failedAt: new Date(now), pendingReason: null, deploy: ended as unknown as Record<string, unknown> });
        failed += 1;
      }
      await releaseLease({ companyId: release.companyId, id: release.siteId }, release.id);
    }
    return { staged, failed };
  }

  /**
   * Staging on the PC (6 Dec): the release a Deploy straight to live would make now, built the same way but not
   * saved, uploaded or numbered for good. Its number is one past the last release, so it never names a real one.
   */
  async function stagingPreview(site: SiteRow) {
    if (!publishTarget(site).staged) throw conflict("Staging on the PC is only for greatstoneint.com.", { code: "website_deploy_wrong_site" });
    const [row] = await db
      .select({ max: sql<number>`coalesce(max(${websiteRelease.number}), 0)` })
      .from(websiteRelease)
      .where(and(eq(websiteRelease.companyId, site.companyId), eq(websiteRelease.siteId, site.id)));
    const number = Number(row?.max ?? 0) + 1;
    const built = await buildRelease(site, number);
    return {
      siteId: site.id,
      number,
      sha256: built.sha256,
      file: built.file,
      checks: built.checks,
      media: built.media.map((m) => ({ key: m.key, contentType: m.contentType })),
    };
  }

  return {
    expireStuckReleases,
    stagingPreview,
    getSite,
    getRelease,
    listReleases,
    startPublish,
    stageForLive,
    retryPlan,
    retry,
    rollbackPlan,
    rollback,
    recoverOnStartup,
  };
}

/**
 * The starter "Approve and Publish" calls (GRE-2139), registered at server
 * start. The approvals route calls it only after `assertCanDecide` checked a
 * signed-in person with website:publish for the site clicked Approve, so the
 * approver is the click. It takes the lease on the same `startPublish` path:
 * a running Publish answers 409 and no release is made.
 */
export function websitePublishStarter(db: Db, options: WebsitePublishOptions = {}): WebsitePublishStarter {
  const service = websitePublishService(db, options);
  return async (input) => {
    if (!input.publishedByUserId) {
      throw forbidden(WEBSITE_MESSAGES["proposal.publish.person_only"], { code: "website_publish_person_only" });
    }
    const site = await service.getSite(input.companyId, input.siteId);
    if (!site) throw notFound(WEBSITE_MESSAGES["perm.not_found"]);
    const release = await service.startPublish(site, { userId: input.publishedByUserId }, {
      approvalId: input.approvalId,
      requestedByAgentId: input.requestedByAgentId,
      requestedByUserId: input.requestedByUserId,
    });
    return { releaseId: release.id };
  };
}
