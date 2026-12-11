import { and, eq, gte, isNull, ne } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { costEvents, pipelineCases, pipelineStages, pipelines } from "@greatstone/db";
import type { AgentChart } from "@greatstone/shared";
import { unprocessable } from "../errors.js";

/**
 * Ask the company, get a chart (ideas lab, 11 Dec 2026). "How many leads did
 * we get this autumn?", "what did we win in November?", "where is the
 * pipeline?" get an answer the agent can send as a picture: each metric comes
 * back already shaped for POST /api/agents/me/charts, plus a one-line answer.
 */

export const COMPANY_NUMBER_METRICS = ["new_leads", "deals_won", "pipeline_by_stage", "ai_spend"] as const;
export type CompanyNumberMetric = (typeof COMPANY_NUMBER_METRICS)[number];

export interface CompanyNumbers {
  metric: CompanyNumberMetric;
  /** The answer in a line, such as "14 new leads in November, up from 9 in October." */
  answer: string;
  total: number;
  chart: AgentChart;
  notes: string[];
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const CURRENCY_SYMBOL: Record<string, string> = { GBP: "£", USD: "$", EUR: "€", GHS: "GH₵" };

/** The last `months` calendar months (UTC), oldest first, ending with the current one. */
export function monthWindow(now: Date, months: number): Array<{ key: string; label: string; long: string; start: Date }> {
  const starts = Array.from({ length: months }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1 - i), 1)));
  const spansYears = starts[0]!.getUTCFullYear() !== starts[starts.length - 1]!.getUTCFullYear();
  return starts.map((start) => {
    const year = start.getUTCFullYear();
    const month = start.getUTCMonth();
    return {
      key: `${year}-${String(month + 1).padStart(2, "0")}`,
      label: spansYears ? `${MONTH_NAMES[month]} ${String(year).slice(2)}` : MONTH_NAMES[month]!,
      long: LONG_MONTHS[month]!,
      start,
    };
  });
}

const monthKey = (at: Date) => `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}`;
const num = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/[£$€,\s]/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};
const dealValue = (fields: Record<string, unknown>) => num(fields.dealValue) ?? num(fields.value) ?? num(fields.amount);
const dealCurrency = (fields: Record<string, unknown>) => {
  const raw = fields.dealCurrency ?? fields.currency;
  return typeof raw === "string" && raw.trim() ? raw.trim().toUpperCase() : null;
};
const round = (value: number) => Math.round(value * 100) / 100;
const money = (value: number, symbol: string) => `${symbol}${Math.round(value).toLocaleString("en-GB")}`;

/** Pure: a monthly series and its one-line answer, comparing the latest two months. */
export function monthlyAnswer(window: ReturnType<typeof monthWindow>, values: number[], describe: (value: number) => string): string {
  const last = values.length - 1;
  const current = values[last] ?? 0;
  const previous = values[last - 1];
  const total = values.reduce((sum, value) => sum + value, 0);
  const head = `${describe(current)} so far in ${window[last]!.long}`;
  if (previous === undefined) return `${head}.`;
  const prior = `${describe(previous)} in ${window[last - 1]!.long}`;
  return `${head}; ${prior}. ${describe(total)} over ${values.length} months.`;
}

/** The currency most deals use; deals in other currencies are left out of sums and noted. */
export function mainCurrency(rows: Array<{ fields: Record<string, unknown> }>): string {
  const tally = new Map<string, number>();
  for (const row of rows) {
    if (dealValue(row.fields) === null) continue;
    const currency = dealCurrency(row.fields) ?? "GBP";
    tally.set(currency, (tally.get(currency) ?? 0) + 1);
  }
  return [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "GBP";
}

export function companyNumbersService(db: Db, deps: { now?: () => Date } = {}) {
  const now = deps.now ?? (() => new Date());

  async function pipelineFor(companyId: string, key?: string) {
    const rows = await db.select({ id: pipelines.id, key: pipelines.key, name: pipelines.name })
      .from(pipelines)
      .where(and(eq(pipelines.companyId, companyId), isNull(pipelines.archivedAt), ...(key ? [eq(pipelines.key, key)] : [])));
    if (key && rows.length === 0) throw unprocessable(`No pipeline with key "${key}"`);
    return rows;
  }

  return {
    async get(companyId: string, metric: CompanyNumberMetric, opts: { months?: number; pipelineKey?: string } = {}): Promise<CompanyNumbers> {
      const at = now();
      const months = Math.min(Math.max(Math.trunc(opts.months ?? 6), 1), 12);
      const window = monthWindow(at, months);
      const from = window[0]!.start;
      const index = new Map(window.map((month, i) => [month.key, i]));
      const labels = window.map((month) => month.label);
      const subtitle = `${window[0]!.long} to ${window[window.length - 1]!.long}`;

      if (metric === "new_leads") {
        const scope = await pipelineFor(companyId, opts.pipelineKey);
        const rows = await db.select({ createdAt: pipelineCases.createdAt, pipelineId: pipelineCases.pipelineId })
          .from(pipelineCases)
          .where(and(eq(pipelineCases.companyId, companyId), gte(pipelineCases.createdAt, from), isNull(pipelineCases.retiredAt)));
        const ids = new Set(scope.map((p) => p.id));
        const values = window.map(() => 0);
        for (const row of rows) {
          if (!ids.has(row.pipelineId)) continue;
          const i = index.get(monthKey(row.createdAt));
          if (i !== undefined) values[i]! += 1;
        }
        const name = opts.pipelineKey ? scope[0]!.name : "all pipelines";
        const plural = (n: number) => `${n} new lead${n === 1 ? "" : "s"}`;
        return {
          metric, total: values.reduce((a, b) => a + b, 0), notes: [`Cases created in ${name}.`],
          answer: monthlyAnswer(window, values, plural),
          chart: { kind: "bar", title: "New leads by month", subtitle, labels, series: [{ name: "New leads", values }], unit: " leads", unitPosition: "after" },
        };
      }

      if (metric === "deals_won") {
        const scope = await pipelineFor(companyId, opts.pipelineKey);
        const ids = new Set(scope.map((p) => p.id));
        const rows = (await db.select({ terminalAt: pipelineCases.terminalAt, fields: pipelineCases.fields, pipelineId: pipelineCases.pipelineId })
          .from(pipelineCases)
          .where(and(eq(pipelineCases.companyId, companyId), eq(pipelineCases.terminalKind, "done"), gte(pipelineCases.terminalAt, from))))
          .filter((row) => ids.has(row.pipelineId) && row.terminalAt);
        const currency = mainCurrency(rows);
        const symbol = CURRENCY_SYMBOL[currency] ?? `${currency} `;
        const values = window.map(() => 0);
        const counts = window.map(() => 0);
        let otherCurrency = 0;
        let noValue = 0;
        for (const row of rows) {
          const i = index.get(monthKey(row.terminalAt!));
          if (i === undefined) continue;
          counts[i]! += 1;
          const value = dealValue(row.fields);
          if (value === null) { noValue += 1; continue; }
          if ((dealCurrency(row.fields) ?? "GBP") !== currency) { otherCurrency += 1; continue; }
          values[i]! += value;
        }
        const notes = [`Deals moved to a won stage, valued in ${currency}.`];
        if (noValue) notes.push(`${noValue} won deal${noValue === 1 ? " has" : "s have"} no value recorded, so ${noValue === 1 ? "it is" : "they are"} counted but not summed.`);
        if (otherCurrency) notes.push(`${otherCurrency} deal${otherCurrency === 1 ? " is" : "s are"} in another currency and left out of the sum.`);
        const wonCount = counts.reduce((a, b) => a + b, 0);
        return {
          metric, total: round(values.reduce((a, b) => a + b, 0)), notes,
          answer: `${monthlyAnswer(window, values.map(round), (v) => money(v, symbol))} ${wonCount} deal${wonCount === 1 ? "" : "s"} won.`,
          chart: { kind: "bar", title: "Deals won by month", subtitle, labels, series: [{ name: "Won", values: values.map(round) }], unit: symbol, unitPosition: "before" },
        };
      }

      if (metric === "pipeline_by_stage") {
        const scope = await pipelineFor(companyId, opts.pipelineKey);
        const rows = await db.select({ pipelineId: pipelineCases.pipelineId, fields: pipelineCases.fields, stage: pipelineStages.name, position: pipelineStages.position, kind: pipelineStages.kind })
          .from(pipelineCases)
          .innerJoin(pipelineStages, eq(pipelineStages.id, pipelineCases.stageId))
          .where(and(eq(pipelineCases.companyId, companyId), isNull(pipelineCases.terminalKind), isNull(pipelineCases.retiredAt), ne(pipelineStages.kind, "cancelled"), ne(pipelineStages.kind, "done")));
        // Without a key, chart the pipeline holding the most open deals.
        const byPipeline = new Map<string, number>();
        for (const row of rows) byPipeline.set(row.pipelineId, (byPipeline.get(row.pipelineId) ?? 0) + 1);
        const chosen = opts.pipelineKey ? scope[0] : scope.slice().sort((a, b) => (byPipeline.get(b.id) ?? 0) - (byPipeline.get(a.id) ?? 0))[0];
        const open = rows.filter((row) => row.pipelineId === chosen?.id);
        const currency = mainCurrency(open);
        const symbol = CURRENCY_SYMBOL[currency] ?? `${currency} `;
        const stages = new Map<string, { position: number; value: number; count: number }>();
        for (const row of open) {
          const entry = stages.get(row.stage) ?? { position: row.position, value: 0, count: 0 };
          entry.count += 1;
          const value = dealValue(row.fields);
          if (value !== null && (dealCurrency(row.fields) ?? "GBP") === currency) entry.value += value;
          stages.set(row.stage, entry);
        }
        const ordered = [...stages.entries()].sort((a, b) => a[1].position - b[1].position).slice(0, 24);
        const total = round(ordered.reduce((sum, [, entry]) => sum + entry.value, 0));
        const deals = ordered.reduce((sum, [, entry]) => sum + entry.count, 0);
        const biggest = ordered.slice().sort((a, b) => b[1].value - a[1].value)[0];
        return {
          metric, total,
          notes: [`Open deals in ${chosen?.name ?? "no pipeline"}, valued in ${currency}.`],
          answer: deals === 0
            ? "No open deals in the pipeline."
            : `${money(total, symbol)} open across ${deals} deal${deals === 1 ? "" : "s"}${biggest && biggest[1].value > 0 ? `; most of it at ${biggest[0]} (${money(biggest[1].value, symbol)})` : ""}.`,
          chart: {
            kind: "bar", title: `Open pipeline by stage`, subtitle: chosen?.name ?? undefined,
            labels: ordered.length ? ordered.map(([stage]) => stage.slice(0, 24)) : ["None"],
            series: [{ name: "Open value", values: ordered.length ? ordered.map(([, entry]) => round(entry.value)) : [0] }],
            unit: symbol, unitPosition: "before",
          },
        };
      }

      const rows = await db.select({ occurredAt: costEvents.occurredAt, costCents: costEvents.costCents })
        .from(costEvents)
        .where(and(eq(costEvents.companyId, companyId), gte(costEvents.occurredAt, from)));
      const values = window.map(() => 0);
      for (const row of rows) {
        const i = index.get(monthKey(row.occurredAt));
        if (i !== undefined) values[i]! += row.costCents / 100;
      }
      const rounded = values.map(round);
      return {
        metric, total: round(rounded.reduce((a, b) => a + b, 0)),
        notes: ["AI model spend reported by agent runs, in US dollars. Subscription runs report little or nothing."],
        answer: monthlyAnswer(window, rounded, (v) => `$${v.toLocaleString("en-GB", { maximumFractionDigits: 0 })} of AI spend`),
        chart: { kind: "line", title: "AI spend by month", subtitle, labels, series: [{ name: "AI spend", values: rounded }], unit: "$", unitPosition: "before" },
      };
    },
  };
}
