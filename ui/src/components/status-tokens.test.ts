import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * GRE-310: the shared notices and chips carry status meaning through the
 * semantic status tokens (`text-status-<tone>`, `bg-status-<tone>-soft`, ...),
 * never through raw palette classes or hex literals. Design guide §5.
 */
const TOKENISED_FILES = [
  "./SystemNotice.tsx",
  "./BlockedReasonChip.tsx",
  "./IssueBlockedNotice.tsx",
  "./IssueColumns.tsx",
  "./DecisionCard.tsx",
  "./IssueRecoveryActionCard.tsx",
];

const RAW_PALETTE_CLASS =
  /\b(?:bg|text|border|ring|fill|stroke|divide|outline)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}\b/g;

const HEX_COLOUR_CLASS = /\b(?:bg|text|border|ring|fill|stroke)-\[#[0-9a-fA-F]{3,8}\]/g;

/**
 * GRE-311 (batch 2): the agent page, the run transcript and the thread
 * interaction card follow the same rule.
 */
const TOKENISED_FILES_BATCH_2 = [
  "../pages/AgentDetail.tsx",
  "./transcript/RunTranscriptView.tsx",
  "./IssueThreadInteractionCard.tsx",
];

function rawColourOffenders(file: string): string[] {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  return [...source.matchAll(RAW_PALETTE_CLASS), ...source.matchAll(HEX_COLOUR_CLASS)].map(
    (match) => match[0],
  );
}

describe("status tokens batch 1", () => {
  for (const file of TOKENISED_FILES) {
    it(`${file} uses status tokens, not raw palette classes`, () => {
      // The project accent fallback in IssueColumns is a folder colour, not a status.
      expect(rawColourOffenders(file)).toEqual([]);
    });
  }
});

describe("status tokens batch 2", () => {
  for (const file of TOKENISED_FILES_BATCH_2) {
    it(`${file} uses status tokens, not raw palette classes`, () => {
      expect(rawColourOffenders(file)).toEqual([]);
    });
  }
});
