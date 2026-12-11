import { and, eq, inArray, isNull, max } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { organisations, pipelineCaseEvents, pipelineCases, pipelineStages, pipelines } from "@greatstone/db";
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
  | "nda_waiting";

export interface MoneyRadarFinding {
  kind: MoneyRadarKind;
  caseId: string;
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
  fields: Record<string, unknown>;
  ndaStatus: string;
  engagementStatus: string;
  engagementSentAt: Date | null;
  createdAt: Date;
  lastActivityAt: Date;
}

export interface MoneyRadar {
  generatedAt: string;
  findings: MoneyRadarFinding[];
  /** Sum of known values per currency, so the headline can say "£42k at stake". */
  atStake: Array<{ currency: string; value: number }>;
  counts: Record<MoneyRadarKind, number>;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const MONEY_RADAR_THRESHOLDS = {
  enquiryHours: 24,
  dealQuietDays: 14,
  engagementDays: 7,
  ndaDays: 7,
} as const;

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

const KIND_WEIGHT: Record<MoneyRadarKind, number> = {
  enquiry_unanswered: 3,
  close_date_passed: 2.5,
  engagement_pack_waiting: 2,
  deal_gone_quiet: 1.5,
  nda_waiting: 1,
};

/** Value at stake, weighted by kind and by how long it has been cold (capped at 60 days). */
function scoreOf(kind: MoneyRadarKind, value: number | null, quietDays: number) {
  const base = value && value > 0 ? Math.log10(value + 10) : 1;
  return Math.round(base * KIND_WEIGHT[kind] * (1 + Math.min(quietDays, 60) / 30) * 100) / 100;
}

/** The rules, kept free of the database so they are easy to test and to read. */
export function classifyMoneyRadar(rows: readonly MoneyRadarCase[], now: Date = new Date()): MoneyRadar {
  const findings: MoneyRadarFinding[] = [];
  for (const row of rows) {
    if (row.stageKind === "done" || row.stageKind === "cancelled") continue;
    if (dealIsClosed(row.fields)) continue;
    const quietMs = now.getTime() - row.lastActivityAt.getTime();
    const quietDays = Math.max(0, Math.floor(quietMs / DAY_MS));
    const value = num(row.fields.dealValue) ?? num(row.fields.value) ?? num(row.fields.amount);
    const currency = text(row.fields.dealCurrency) ?? text(row.fields.currency);
    const contact = text(row.fields.contactPerson) ?? text(row.fields.contactName) ?? text(row.fields.email);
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

    const closeBy = dayOnly(row.fields.expectedCloseDate);
    if (closeBy && closeBy.getTime() < now.getTime()) {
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
    if (row.ndaStatus === "required" && row.stagePosition > 0 && quietDays >= MONEY_RADAR_THRESHOLDS.ndaDays) {
      add(
        "nda_waiting",
        `NDA still not signed after ${quietDays} quiet days, which blocks client detail.`,
        "Draft a resend of the NDA with one line on why it unlocks the next step.",
      );
      continue;
    }
    if (quietDays >= MONEY_RADAR_THRESHOLDS.dealQuietDays) {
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
  } as Record<MoneyRadarKind, number>;
  for (const finding of findings) counts[finding.kind] += 1;
  return {
    generatedAt: now.toISOString(),
    findings,
    atStake: [...totals.entries()].map(([currency, value]) => ({ currency, value })).sort((a, b) => b.value - a.value),
    counts,
  };
}

export function moneyRadarService(db: Db) {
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
          fields: pipelineCases.fields,
          ndaStatus: pipelineCases.ndaStatus,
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
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const events = await db
          .select({ caseId: pipelineCaseEvents.caseId, at: max(pipelineCaseEvents.createdAt) })
          .from(pipelineCaseEvents)
          .where(and(eq(pipelineCaseEvents.companyId, companyId), inArray(pipelineCaseEvents.caseId, chunk)))
          .groupBy(pipelineCaseEvents.caseId);
        for (const event of events) if (event.at) lastEvents.set(event.caseId, new Date(event.at));
      }
      const cases: MoneyRadarCase[] = rows.map((row) => {
        const event = lastEvents.get(row.id);
        const updated = row.updatedAt;
        return {
          ...row,
          fields: (row.fields ?? {}) as Record<string, unknown>,
          lastActivityAt: event && event > updated ? event : updated,
        };
      });
      const radar = classifyMoneyRadar(cases, opts.now);
      const limit = Math.max(1, Math.min(opts.limit ?? 25, 200));
      return { ...radar, findings: radar.findings.slice(0, limit) };
    },
  };
}
