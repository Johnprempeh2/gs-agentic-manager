import sharp from "sharp";
import type { AgentChart } from "@greatstone/shared";

/**
 * Charts for chat (ideas lab, 11 Dec 2026). Draws a clean chart as SVG and
 * turns it into a PNG, so an answer with numbers can arrive as a picture in
 * Messages and on the phone. No chart library: bars and lines are simple.
 */

const WIDTH = 1200;
const HEIGHT = 750;
const PAD = { top: 150, right: 60, bottom: 110, left: 120 };
const COLOURS = ["#127A55", "#2F6FDE", "#D9822B", "#8B5CF6"];
const INK = "#16181D";
const MUTED = "#6B7280";
const GRID = "#E5E7EB";
const FONT = "Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif";

function escapeXml(value: string) {
  return value.replace(/[<>&"']/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[ch]!);
}

/** Round numbers for the axis: 0, 25k, 50k rather than 0, 23,417. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  const low = Math.min(0, min);
  const high = max <= low ? low + 1 : max;
  const raw = (high - low) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? raw;
  const start = Math.floor(low / step) * step;
  const ticks: number[] = [];
  for (let value = start; value <= high + step * 0.001; value += step) ticks.push(Number(value.toFixed(10)));
  if (ticks[ticks.length - 1]! < high) ticks.push(ticks[ticks.length - 1]! + step);
  return ticks;
}

/** 1,234 / 12.5k / 3.2m, with the unit where it belongs. */
export function formatValue(value: number, chart: Pick<AgentChart, "unit" | "unitPosition">): string {
  const abs = Math.abs(value);
  const short = abs >= 1_000_000 ? `${trim(value / 1_000_000)}m` : abs >= 10_000 ? `${trim(value / 1_000)}k` : value.toLocaleString("en-GB", { maximumFractionDigits: 1 });
  const unit = chart.unit ?? "";
  if (!unit) return short;
  return chart.unitPosition === "after" ? `${short}${unit}` : value < 0 ? `-${unit}${short.slice(1)}` : `${unit}${short}`;
}

function trim(value: number) {
  return value.toFixed(1).replace(/\.0$/, "");
}

export function chartSvg(chart: AgentChart): string {
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const all = chart.series.flatMap((s) => s.values);
  const ticks = niceTicks(Math.min(...all), Math.max(...all));
  const lo = ticks[0]!;
  const hi = ticks[ticks.length - 1]!;
  const y = (value: number) => PAD.top + plotH - ((value - lo) / (hi - lo)) * plotH;
  const n = chart.labels.length;
  const slot = plotW / n;
  const parts: string[] = [];

  parts.push(`<rect width="${WIDTH}" height="${HEIGHT}" fill="#FFFFFF"/>`);
  parts.push(`<text x="${PAD.left - 60}" y="70" font-family="${FONT}" font-size="40" font-weight="700" fill="${INK}">${escapeXml(chart.title)}</text>`);
  if (chart.subtitle) parts.push(`<text x="${PAD.left - 60}" y="108" font-family="${FONT}" font-size="24" fill="${MUTED}">${escapeXml(chart.subtitle)}</text>`);

  if (chart.series.length > 1) {
    let lx = WIDTH - PAD.right;
    [...chart.series].reverse().forEach((series, reversedIndex) => {
      const index = chart.series.length - 1 - reversedIndex;
      const width = series.name.length * 12 + 40;
      lx -= width;
      parts.push(`<rect x="${lx}" y="${PAD.top - 48}" width="16" height="16" rx="4" fill="${COLOURS[index]}"/>`);
      parts.push(`<text x="${lx + 24}" y="${PAD.top - 34}" font-family="${FONT}" font-size="20" fill="${INK}">${escapeXml(series.name)}</text>`);
    });
  }

  for (const tick of ticks) {
    const ty = y(tick);
    parts.push(`<line x1="${PAD.left}" x2="${WIDTH - PAD.right}" y1="${ty}" y2="${ty}" stroke="${tick === 0 ? "#C7CBD1" : GRID}" stroke-width="${tick === 0 ? 2 : 1}"/>`);
    parts.push(`<text x="${PAD.left - 16}" y="${ty + 7}" text-anchor="end" font-family="${FONT}" font-size="20" fill="${MUTED}">${escapeXml(formatValue(tick, chart))}</text>`);
  }

  const labelEvery = Math.ceil(n / 12);
  chart.labels.forEach((label, i) => {
    if (i % labelEvery !== 0 && i !== n - 1) return;
    parts.push(`<text x="${PAD.left + slot * (i + 0.5)}" y="${HEIGHT - PAD.bottom + 40}" text-anchor="middle" font-family="${FONT}" font-size="20" fill="${MUTED}">${escapeXml(label)}</text>`);
  });

  if (chart.kind === "bar") {
    const groups = chart.series.length;
    const groupW = slot * 0.7;
    const barW = groupW / groups;
    chart.series.forEach((series, si) => {
      series.values.forEach((value, i) => {
        const x = PAD.left + slot * i + (slot - groupW) / 2 + barW * si;
        const top = y(Math.max(value, 0));
        const height = Math.max(1, Math.abs(y(value) - y(0)));
        parts.push(`<rect x="${x + 2}" y="${top}" width="${Math.max(2, barW - 4)}" height="${height}" rx="6" fill="${COLOURS[si]}"/>`);
        if (groups === 1 && n <= 12) {
          parts.push(`<text x="${x + barW / 2}" y="${top - 12}" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="600" fill="${INK}">${escapeXml(formatValue(value, chart))}</text>`);
        }
      });
    });
  } else {
    chart.series.forEach((series, si) => {
      const points = series.values.map((value, i) => `${PAD.left + slot * (i + 0.5)},${y(value)}`);
      parts.push(`<polyline points="${points.join(" ")}" fill="none" stroke="${COLOURS[si]}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`);
      series.values.forEach((value, i) => {
        parts.push(`<circle cx="${PAD.left + slot * (i + 0.5)}" cy="${y(value)}" r="${i === n - 1 ? 9 : 5}" fill="${COLOURS[si]}"/>`);
      });
      const last = series.values[n - 1]!;
      parts.push(`<text x="${PAD.left + slot * (n - 0.5)}" y="${y(last) - 20}" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="700" fill="${COLOURS[si]}">${escapeXml(formatValue(last, chart))}</text>`);
    });
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">${parts.join("")}</svg>`;
}

export async function renderChartPng(chart: AgentChart): Promise<Buffer> {
  return sharp(Buffer.from(chartSvg(chart))).png().toBuffer();
}
