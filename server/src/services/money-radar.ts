import { and, count, eq, inArray, isNotNull, isNull, like, max, not, or, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { crmFiles, crmTimelineEntries, organisationContacts, organisations, pipelineCaseEvents, pipelineCases, pipelineStages, pipelines } from "@greatstone/db";
import { WEBSITE_ENQUIRIES_PIPELINE_KEY } from "./website/enquiries.js";

/**
 * Money radar (ideas lab, 11 Dec 2026): the places money is going cold, each
 * with a value where we know one and the next step that would warm it up.
 * Everest reads it on the night shift and on demand ("where's the money?"),
 * then drafts the follow-ups so John only has to say yes.
 *
 * Read only. The scan is plain rules over the CRM, so it costs no AI and
 * gives the same answer every time; the agent does the judgement and writing.
 */

export type MoneyRadarKind =
  | "enquiry_unanswered"
  | "deal_gone_quiet"
  | "close_date_passed"
  | "engagement_pack_waiting"
  | "nda_waiting"
  | "client_gone_quiet";

export interface MoneyRadarFinding {
  kind: MoneyRadarKind;
  /** The CRM case; null for a client relationship with no open case. */
  caseId: string | null;
  organisationId?: string | null;
  title: string;
  pipeline: string;
  stage: string;
  organisation: string | null;
  contact: string | null;
  value: number | null;
  currency: string | null;
  /** Days since anything happened on the case. */
  quietDays: number;
  /** Why it is on the radar, in one plain sentence. */
  why: string;
  /** The step that would move it, for the agent to draft. */
  nextStep: string;
  /** Higher is more urgent: value at stake weighted by how cold it is. */
  score: number;
}

export interface MoneyRadarCase {
  id: string;
  title: string;
  pipelineKey: string;
  pipelineName: string;
  stageName: string;
  stageKind: string;
  stagePosition: number;
  organisation: string | null;
  caseKey: string;
  fields: Record<string, unknown>;
  ndaStatus: string;
  /** Set when a person changes the NDA; null means it still holds its starting value. */
  ndaStatusChangedAt: Date | null;
  engagementStatus: string;
  engagementSentAt: Date | null;
  createdAt: Date;
  lastActivityAt: Date;
  /** Newest dated entry in the case's imported CRM history (timeline or files); null when it has none. */
  crmLastActivityAt?: Date | null;
}

export interface MoneyRadar {
  generatedAt: string;
  findings: MoneyRadarFinding[];
  /** Sum of known values per currency, so the headline can say "£42k at stake". */
  atStake: Array<{ currency: string; value: number }>;
  /** Per kind, plus `lead_unqualified`: £0 web-form leads nobody has qualified, counted but not listed. */
  counts: Record<MoneyRadarKind | "lead_unqualified", number>;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const MONEY_RADAR_THRESHOLDS = {
  enquiryHours: 24,
  dealQuietDays: 14,
  engagementDays: 7,
  ndaDays: 7,
  clientQuietDays: 45,
  importDormantDays: 365,
} as const;

/** A client organisation and the last time anything happened with it. */
export interface MoneyRadarClient {
  id: string;
  name: string;
  lastActivityAt: Date;
  /** Came in from a CRM import, so its own timestamps are the import day, not a real touch (GRE-9324). */
  imported?: boolean;
  /** People linked to the organisation. */
  contactCount?: number;
  /** Newest real touch: CRM history for it or its cases, or a person or agent on its cases. Null when none. */
  realLastActivityAt?: Date | null;
}

/**
 * The last time we really touched a client. An imported client with no linked
 * person and no history is only a name from the import: nobody can write it a
 * check-in, so it is not on the radar (GRE-9324). Null means leave it off.
 */
function clientLastTouch(client: MoneyRadarClient): Date | null {
  if (!client.imported) return client.lastActivityAt;
  if (client.realLastActivityAt) return client.realLastActivityAt;
  return (client.contactCount ?? 0) > 0 ? client.lastActivityAt : null;
}

/** A test entry someone sent through a web form ("Contact Form - ... TEST PLEASE IGNORE", GRE-9324). */
function isTestEntry(...values: Array<string | null>) {
  return values.some((value) => value !== null && value.toLowerCase().includes("test please ignore"));
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.replace(/[,£$€\s]/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function dayOnly(value: unknown): Date | null {
  const raw = text(value);
  if (!raw || !/^\d{4}-\d{2}-\d{2}/.test(raw)) return null;
  const parsed = new Date(`${raw.slice(0, 10)}T23:59:59Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function dealIsClosed(fields: Record<string, unknown>) {
  const status = text(fields.dealStatus)?.toLowerCase();
  return status === "won" || status === "lost";
}

/**
 * The Pipedrive import (18 Oct) left every deal on the column default, NDA
 * "required", so hundreds of licence renewals that need no NDA looked like
 * NDAs waiting (GRE-8562). An imported case only counts once a person has
 * set its NDA status.
 */
function isPipedriveImport(row: MoneyRadarCase) {
  return row.caseKey.startsWith("pipedrive-") || text(row.fields.pipedriveDealId) !== null || text(row.fields.pipedriveLeadId) !== null;
}

function ndaIsImportDefault(row: MoneyRadarCase) {
  return isPipedriveImport(row) && row.ndaStatusChangedAt === null;
}

/**
 * An imported case looks touched on the import day (18 Oct), so its own
 * timestamps say nothing about real silence. Its last real activity is the
 * newest of its CRM history and the Pipedrive update and created dates. Over a
 * year of that and it is dormant: old web-form spam and long-dead leads, not
 * money going cold (GRE-8926).
 */
function importLastActivity(row: MoneyRadarCase): Date | null {
  if (!isPipedriveImport(row)) return null;
  const dates = [row.crmLastActivityAt ?? null, dayOnly(row.fields.pipedriveUpdatedOn), dayOnly(row.fields.addedOn)]
    .filter((date): date is Date => date !== null)
    .map((date) => date.getTime());
  // No real date at all: keep the current rules rather than guess.
  if (dates.length === 0) return null;
  return new Date(Math.max(...dates));
}

/**
 * Pipedrive's "Auto Generated Leads" pipeline holds raw web forms (trial
 * downloads, contact-form spam) that nobody has qualified yet. While one sits
 * there at £0 with no human owner it is not a deal, so it cannot go quiet
 * (GRE-9211). It is counted, not listed.
 */
function isUnqualifiedLead(row: MoneyRadarCase, value: number | null) {
  if (!isPipedriveImport(row) || (value !== null && value !== 0)) return false;
  const owner = text(row.fields.dealOwner);
  if (owner !== null && owner.toLowerCase() !== "admin") return false;
  const qualifying = [row.stageName, text(row.fields.pipedriveStage) ?? ""].some((stage) => stage.toLowerCase().includes("leads to qualify"));
  return qualifying || row.pipelineName.trim().toLowerCase() === "auto generated leads";
}

const KIND_WEIGHT: Record<MoneyRadarKind, number> = {
  enquiry_unanswered: 3,
  close_date_passed: 2.5,
  engagement_pack_waiting: 2,
  deal_gone_quiet: 1.5,
  nda_waiting: 1,
  client_gone_quiet: 1.2,
};

/** Value at stake, weighted by kind and by how long it has been cold (capped at 60 days). */
function scoreOf(kind: MoneyRadarKind, value: number | null, quietDays: number) {
  const base = value && value > 0 ? Math.log10(value + 10) : 1;
  return Math.round(base * KIND_WEIGHT[kind] * (1 + Math.min(quietDays, 60) / 30) * 100) / 100;
}

/** The rules, kept free of the database so they are easy to test and to read. */
export function classifyMoneyRadar(rows: readonly MoneyRadarCase[], now: Date = new Date(), clients: readonly MoneyRadarClient[] = []): MoneyRadar {
  const findings: MoneyRadarFinding[] = [];
  for (const client of clients) {
    const lastTouch = clientLastTouch(client);
    if (!lastTouch) continue;
    const quietDays = Math.max(0, Math.floor((now.getTime() - lastTouch.getTime()) / DAY_MS));
    if (quietDays < MONEY_RADAR_THRESHOLDS.clientQuietDays) continue;
    findings.push({
      kind: "client_gone_quiet",
      caseId: null,
      organisationId: client.id,
      title: client.name,
      pipeline: "Clients",
      stage: "Client",
      organisation: client.name,
      contact: null,
      value: null,
      currency: null,
      quietDays,
      why: `A client we have not touched in ${quietDays} days.`,
      nextStep: "Draft a warm check-in with something useful for them (a result, an idea, an introduction), and look for the next piece of work.",
      score: scoreOf("client_gone_quiet", null, quietDays),
    });
  }
  let leadUnqualified = 0;
  for (const row of rows) {
    if (row.stageKind === "done" || row.stageKind === "cancelled") continue;
    if (dealIsClosed(row.fields)) continue;
    // An imported case is quiet since its last real activity, not the import day (GRE-9211).
    const realLastActivity = row.pipelineKey === WEBSITE_ENQUIRIES_PIPELINE_KEY ? null : importLastActivity(row);
    const quietMs = now.getTime() - (realLastActivity ?? row.lastActivityAt).getTime();
    const quietDays = Math.max(0, Math.floor(quietMs / DAY_MS));
    const value = num(row.fields.dealValue) ?? num(row.fields.value) ?? num(row.fields.amount);
    const currency = text(row.fields.dealCurrency) ?? text(row.fields.currency);
    const contact = text(row.fields.contactPerson) ?? text(row.fields.contactName) ?? text(row.fields.email);
    if (isTestEntry(row.title, contact, text(row.fields.contactName), text(row.fields.email))) continue;
    const base = {
      caseId: row.id,
      title: row.title,
      pipeline: row.pipelineName,
      stage: row.stageName,
      organisation: row.organisation,
      contact,
      value,
      currency,
      quietDays,
    };
    const add = (kind: MoneyRadarKind, why: string, nextStep: string) =>
      findings.push({ ...base, kind, why, nextStep, score: scoreOf(kind, value, quietDays) });

    if (row.pipelineKey === WEBSITE_ENQUIRIES_PIPELINE_KEY) {
      const untouched = row.lastActivityAt.getTime() - row.createdAt.getTime() < 60_000;
      if (row.stagePosition === 0 && untouched && quietMs >= MONEY_RADAR_THRESHOLDS.enquiryHours * 3_600_000) {
        const hours = Math.floor(quietMs / 3_600_000);
        add(
          "enquiry_unanswered",
          `Website enquiry with no reply for ${hours < 48 ? `${hours} hours` : `${quietDays} days`}.`,
          "Draft a reply that answers what they asked and offers two meeting times.",
        );
      }
      continue;
    }

    const dormant = realLastActivity !== null && quietMs > MONEY_RADAR_THRESHOLDS.importDormantDays * DAY_MS;
    const closeBy = dayOnly(row.fields.expectedCloseDate);
    if (closeBy && closeBy.getTime() < now.getTime()) {
      if (dormant) continue;
      const overdue = Math.floor((now.getTime() - closeBy.getTime()) / DAY_MS);
      add(
        "close_date_passed",
        `Expected to close ${overdue === 0 ? "today" : `${overdue} days ago`} and still open.`,
        "Draft a short check-in asking what is holding it up, and suggest a new close date.",
      );
      continue;
    }
    if (row.engagementStatus === "sent" && row.engagementSentAt) {
      const waiting = Math.floor((now.getTime() - row.engagementSentAt.getTime()) / DAY_MS);
      if (waiting >= MONEY_RADAR_THRESHOLDS.engagementDays) {
        add(
          "engagement_pack_waiting",
          `Engagement pack sent ${waiting} days ago and not accepted.`,
          "Draft a nudge that restates the outcome they get and offers a 15-minute call to close questions.",
        );
        continue;
      }
    }
    if (row.ndaStatus === "required" && !ndaIsImportDefault(row) && row.stagePosition > 0 && quietDays >= MONEY_RADAR_THRESHOLDS.ndaDays) {
      add(
        "nda_waiting",
        `NDA still not signed after ${quietDays} quiet days, which blocks client detail.`,
        "Draft a resend of the NDA with one line on why it unlocks the next step.",
      );
      continue;
    }
    // A planned next step today or later means the deal is not quiet, it is
    // waiting on a date (GRE-8779). Imported deals look quiet from the import day.
    const nextStep = dayOnly(row.fields.nextActivityDate);
    const nextStepPlanned = nextStep !== null && nextStep.getTime() >= now.getTime();
    if (quietDays >= MONEY_RADAR_THRESHOLDS.dealQuietDays && !nextStepPlanned && !dormant) {
      if (isUnqualifiedLead(row, value)) {
        leadUnqualified += 1;
        continue;
      }
      add(
        "deal_gone_quiet",
        `Nothing has happened for ${quietDays} days.`,
        "Draft a follow-up with a reason to talk now (news, a result, a useful idea), not a plain chase.",
      );
    }
  }

  findings.sort((a, b) => b.score - a.score);
  const totals = new Map<string, number>();
  for (const finding of findings) {
    if (finding.value && finding.value > 0) {
      const key = finding.currency ?? "unknown";
      totals.set(key, (totals.get(key) ?? 0) + finding.value);
    }
  }
  const counts = {
    enquiry_unanswered: 0,
    deal_gone_quiet: 0,
    close_date_passed: 0,
    engagement_pack_waiting: 0,
    nda_waiting: 0,
    client_gone_quiet: 0,
    lead_unqualified: leadUnqualified,
  } as MoneyRadar["counts"];
  for (const finding of findings) counts[finding.kind] += 1;
  return {
    generatedAt: now.toISOString(),
    findings,
    atStake: [...totals.entries()].map(([currency, value]) => ({ currency, value })).sort((a, b) => b.value - a.value),
    counts,
  };
}

export function moneyRadarService(db: Db) {
  /**
   * Per organisation: how many people are linked, and the newest real touch
   * (CRM history on it or its cases, or a person or agent acting on its cases).
   */
  async function clientTouches(companyId: string) {
    const contacts = new Map<string, number>();
    const contactRows = await db
      .select({ organisationId: organisationContacts.organisationId, n: count() })
      .from(organisationContacts)
      .where(and(eq(organisationContacts.companyId, companyId), isNull(organisationContacts.archivedAt), isNotNull(organisationContacts.organisationId)))
      .groupBy(organisationContacts.organisationId);
    for (const row of contactRows) if (row.organisationId) contacts.set(row.organisationId, Number(row.n));

    const caseOrg = and(eq(pipelineCases.companyId, companyId), isNotNull(pipelineCases.organisationId));
    // The Pipedrive import runs as the person who started it, so the "ingested"
    // and "Moved in Pipedrive" events it writes look like a person on the case
    // on the import day. They are not a touch (GRE-9429).
    const importBookkeeping = and(
      or(
        like(pipelineCases.caseKey, "pipedrive-%"),
        sql`${pipelineCases.fields} ->> 'pipedriveDealId' is not null`,
        sql`${pipelineCases.fields} ->> 'pipedriveLeadId' is not null`,
      ),
      or(
        eq(pipelineCaseEvents.type, "ingested"),
        sql`coalesce(${pipelineCaseEvents.payload} ->> 'reason', '') = 'Moved in Pipedrive'`,
      ),
    )!;
    const dated = await Promise.all([
      db.select({ organisationId: crmTimelineEntries.organisationId, at: max(crmTimelineEntries.occurredAt) })
        .from(crmTimelineEntries)
        .where(and(eq(crmTimelineEntries.companyId, companyId), isNotNull(crmTimelineEntries.organisationId)))
        .groupBy(crmTimelineEntries.organisationId),
      db.select({ organisationId: pipelineCases.organisationId, at: max(crmTimelineEntries.occurredAt) })
        .from(crmTimelineEntries)
        .innerJoin(pipelineCases, eq(pipelineCases.id, crmTimelineEntries.caseId))
        .where(and(eq(crmTimelineEntries.companyId, companyId), caseOrg))
        .groupBy(pipelineCases.organisationId),
      db.select({ organisationId: crmFiles.organisationId, at: max(crmFiles.addedAt) })
        .from(crmFiles)
        .where(and(eq(crmFiles.companyId, companyId), isNotNull(crmFiles.organisationId)))
        .groupBy(crmFiles.organisationId),
      db.select({ organisationId: pipelineCases.organisationId, at: max(crmFiles.addedAt) })
        .from(crmFiles)
        .innerJoin(pipelineCases, eq(pipelineCases.id, crmFiles.caseId))
        .where(and(eq(crmFiles.companyId, companyId), caseOrg))
        .groupBy(pipelineCases.organisationId),
      db.select({ organisationId: pipelineCases.organisationId, at: max(pipelineCaseEvents.createdAt) })
        .from(pipelineCaseEvents)
        .innerJoin(pipelineCases, eq(pipelineCases.id, pipelineCaseEvents.caseId))
        .where(and(eq(pipelineCaseEvents.companyId, companyId), inArray(pipelineCaseEvents.actorType, ["user", "agent"]), caseOrg, not(importBookkeeping)))
        .groupBy(pipelineCases.organisationId),
    ]);
    const lastTouch = new Map<string, Date>();
    for (const row of dated.flat()) {
      if (!row.organisationId || !row.at) continue;
      const at = new Date(row.at);
      const known = lastTouch.get(row.organisationId);
      if (!known || at > known) lastTouch.set(row.organisationId, at);
    }
    return { contacts, lastTouch };
  }

  return {
    async scan(companyId: string, opts: { limit?: number; now?: Date } = {}): Promise<MoneyRadar> {
      const rows = await db
        .select({
          id: pipelineCases.id,
          title: pipelineCases.title,
          pipelineKey: pipelines.key,
          pipelineName: pipelines.name,
          stageName: pipelineStages.name,
          stageKind: pipelineStages.kind,
          stagePosition: pipelineStages.position,
          organisation: organisations.name,
          organisationId: pipelineCases.organisationId,
          caseKey: pipelineCases.caseKey,
          fields: pipelineCases.fields,
          ndaStatus: pipelineCases.ndaStatus,
          ndaStatusChangedAt: pipelineCases.ndaStatusChangedAt,
          engagementStatus: pipelineCases.engagementStatus,
          engagementSentAt: pipelineCases.engagementSentAt,
          createdAt: pipelineCases.createdAt,
          updatedAt: pipelineCases.updatedAt,
        })
        .from(pipelineCases)
        .innerJoin(pipelines, eq(pipelines.id, pipelineCases.pipelineId))
        .innerJoin(pipelineStages, eq(pipelineStages.id, pipelineCases.stageId))
        .leftJoin(organisations, eq(organisations.id, pipelineCases.organisationId))
        .where(and(
          eq(pipelineCases.companyId, companyId),
          isNull(pipelineCases.retiredAt),
          isNull(pipelineCases.terminalKind),
          isNull(pipelineCases.parentCaseId),
          isNull(pipelines.archivedAt),
          inArray(pipelineStages.kind, ["working", "review"]),
        ));
      const ids = rows.map((row) => row.id);
      const lastEvents = new Map<string, Date>();
      const crmLast = new Map<string, Date>();
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const events = await db
          .select({ caseId: pipelineCaseEvents.caseId, at: max(pipelineCaseEvents.createdAt) })
          .from(pipelineCaseEvents)
          .where(and(eq(pipelineCaseEvents.companyId, companyId), inArray(pipelineCaseEvents.caseId, chunk)))
          .groupBy(pipelineCaseEvents.caseId);
        for (const event of events) if (event.at) lastEvents.set(event.caseId, new Date(event.at));
        // The newest dated CRM history (the same rows /cases/:id/crm-history shows).
        const timeline = await db
          .select({ caseId: crmTimelineEntries.caseId, at: max(crmTimelineEntries.occurredAt) })
          .from(crmTimelineEntries)
          .where(and(eq(crmTimelineEntries.companyId, companyId), inArray(crmTimelineEntries.caseId, chunk)))
          .groupBy(crmTimelineEntries.caseId);
        const files = await db
          .select({ caseId: crmFiles.caseId, at: max(crmFiles.addedAt) })
          .from(crmFiles)
          .where(and(eq(crmFiles.companyId, companyId), inArray(crmFiles.caseId, chunk)))
          .groupBy(crmFiles.caseId);
        for (const entry of [...timeline, ...files]) {
          if (!entry.caseId || !entry.at) continue;
          const at = new Date(entry.at);
          const known = crmLast.get(entry.caseId);
          if (!known || at > known) crmLast.set(entry.caseId, at);
        }
      }
      const cases: MoneyRadarCase[] = rows.map((row) => {
        const event = lastEvents.get(row.id);
        const updated = row.updatedAt;
        return {
          ...row,
          fields: (row.fields ?? {}) as Record<string, unknown>,
          lastActivityAt: event && event > updated ? event : updated,
          crmLastActivityAt: crmLast.get(row.id) ?? null,
        };
      });
      // Clients: the latest of the organisation's own update and any case of theirs.
      const clientRows = await db
        .select({ id: organisations.id, name: organisations.name, source: organisations.source, updatedAt: organisations.updatedAt, caseAt: max(pipelineCases.updatedAt) })
        .from(organisations)
        .leftJoin(pipelineCases, and(eq(pipelineCases.organisationId, organisations.id), eq(pipelineCases.companyId, companyId)))
        .where(and(eq(organisations.companyId, companyId), eq(organisations.status, "client"), isNull(organisations.archivedAt), eq(organisations.isTestClient, false)))
        .groupBy(organisations.id, organisations.name, organisations.source, organisations.updatedAt);
      const openByOrganisation = new Set(rows.map((row) => row.organisationId).filter(Boolean));
      const quietClients = clientRows.filter((row) => !openByOrganisation.has(row.id));
      const touches = quietClients.some((row) => row.source !== "manual") ? await clientTouches(companyId) : null;
      const clients: MoneyRadarClient[] = quietClients.map((row) => {
        const caseAt = row.caseAt ? new Date(row.caseAt) : null;
        return {
          id: row.id,
          name: row.name,
          lastActivityAt: caseAt && caseAt > row.updatedAt ? caseAt : row.updatedAt,
          imported: row.source !== "manual",
          contactCount: touches?.contacts.get(row.id) ?? 0,
          realLastActivityAt: touches?.lastTouch.get(row.id) ?? null,
        };
      });
      const radar = classifyMoneyRadar(cases, opts.now, clients);
      const limit = Math.max(1, Math.min(opts.limit ?? 25, 200));
      return { ...radar, findings: radar.findings.slice(0, limit) };
    },
  };
}
