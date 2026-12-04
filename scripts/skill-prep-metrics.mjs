// Builds the skill preparation report that tests/metrics-budgets/budgets.json
// judges (rows skill-prep-warm-median and skill-prep-warm-max; GRE-7191).
// Kept apart from benchmark-skill-preparation.ts so it can be tested without a
// database.
import os from "node:os";

export function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const round = (value) => (value === null ? null : Math.round(value * 100) / 100);

// samples: [{ label: "cold" | "warm-..." , durationMs }, ...]; the first cold sample is reported apart.
export function buildSkillPrepReport({ samples, inventory, materializedRemoteFiles, slowMs = 0, measuredAt = new Date(), host = hostInfo() }) {
  const cold = samples.find((sample) => sample.label === "cold");
  const warm = samples.filter((sample) => sample.label !== "cold").map((sample) => sample.durationMs);
  return {
    measuredAt: measuredAt.toISOString(),
    command: "pnpm bench:skill-prep",
    host,
    inventory,
    materializedRemoteFiles,
    slowMs,
    skillPrep: {
      coldMs: cold?.durationMs ?? null,
      warm: { n: warm.length, medianMs: round(median(warm)), maxMs: warm.length ? Math.max(...warm) : null },
    },
    samples,
  };
}

export function hostInfo() {
  return { platform: process.platform, arch: process.arch, cpus: os.cpus().length, loadAvg1m: round(os.loadavg()[0]) };
}
