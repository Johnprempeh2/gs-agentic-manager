/**
 * The company's own words for a voice call: names of agents, projects and
 * clients, the owner's custom terms, and mis-hearings learned on earlier calls.
 *
 * Speech-to-text gets a short glossary to listen for. The brain gets the full
 * glossary, the learned corrections and the words the speech model was unsure
 * of, so it can spot a likely mis-hearing ("strata freak") and check it
 * against what GSAM knows ("Strata Freight") before acting on it.
 */

import { and, desc, eq, isNull } from "drizzle-orm";
import { agents, companies, organisations, projects, type Db } from "@greatstone/db";
import {
  VOICE_CALL_CORRECTIONS_MAX,
  VOICE_CALL_TERM_MAX,
  type VoiceCallCorrection,
  type VoiceCallSettings,
} from "@greatstone/shared";

/** Whisper reads about 220 tokens of prompt; the service caps it at 700 characters. */
const STT_PROMPT_CHARS = 650;
/** How many names the brain sees in its glossary. */
const GLOSSARY_MAX = 400;
const CRM_NAMES_MAX = 250;

export interface VoiceVocabulary {
  /** Short glossary for speech-to-text, most important terms first. */
  sttPrompt: string;
  /** Every known term, for the brain. */
  glossary: string[];
  corrections: VoiceCallCorrection[];
}

function cleanTerm(value: string) {
  return value.replace(/\s+/g, " ").trim().slice(0, VOICE_CALL_TERM_MAX);
}

/** Unique, cleaned terms in their first-seen order. */
export function uniqueTerms(terms: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of terms) {
    const term = cleanTerm(raw);
    const key = term.toLowerCase();
    if (term.length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push(term);
  }
  return out;
}

/** Joins terms into a glossary prompt that fits the speech model's limit. */
export function sttPromptFor(terms: string[], maxChars = STT_PROMPT_CHARS): string {
  let prompt = "";
  for (const term of terms) {
    const next = prompt ? `${prompt}, ${term}` : term;
    if (next.length > maxChars) break;
    prompt = next;
  }
  return prompt ? `${prompt}.` : "";
}

export function composeVocabulary(input: {
  stored?: VoiceCallSettings;
  companyName?: string | null;
  agentNames?: string[];
  projectNames?: string[];
  crmNames?: string[];
}): VoiceVocabulary {
  const corrections = (input.stored?.corrections ?? []).filter((item) => item.heard.trim() && item.meant.trim());
  // Most important first: the speech glossary is short, so what the owner
  // taught it and the company's own names come before CRM names.
  const priority = uniqueTerms([
    ...corrections.map((item) => item.meant),
    ...(input.stored?.vocabulary ?? []),
    ...(input.companyName ? [input.companyName] : []),
    ...(input.agentNames ?? []),
    ...(input.projectNames ?? []),
  ]);
  const glossary = uniqueTerms([...priority, ...(input.crmNames ?? [])]).slice(0, GLOSSARY_MAX);
  return { sttPrompt: sttPromptFor(glossary), glossary, corrections };
}

export async function loadVoiceVocabulary(db: Db, companyId: string, stored?: VoiceCallSettings): Promise<VoiceVocabulary> {
  const [company] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)).limit(1);
  const agentRows = await db.select({ name: agents.name }).from(agents).where(eq(agents.companyId, companyId)).limit(200);
  const projectRows = await db
    .select({ name: projects.name })
    .from(projects)
    .where(and(eq(projects.companyId, companyId), isNull(projects.archivedAt)))
    .limit(150);
  const crmRows = await db
    .select({ name: organisations.name })
    .from(organisations)
    .where(eq(organisations.companyId, companyId))
    .orderBy(desc(organisations.updatedAt))
    .limit(CRM_NAMES_MAX);
  return composeVocabulary({
    stored,
    companyName: company?.name ?? null,
    agentNames: agentRows.map((row) => row.name),
    projectNames: projectRows.map((row) => row.name),
    crmNames: crmRows.map((row) => row.name),
  });
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Swaps known mis-hearings for what the person meant, whole words only. */
export function applyCorrections(text: string, corrections: VoiceCallCorrection[]): { text: string; applied: VoiceCallCorrection[] } {
  let out = text;
  const applied: VoiceCallCorrection[] = [];
  // Longest first, so "strata freak" wins over "freak".
  for (const item of [...corrections].sort((a, b) => b.heard.length - a.heard.length)) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(item.heard.trim()).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "giu");
    if (pattern.test(out)) {
      out = out.replace(pattern, item.meant);
      applied.push(item);
    }
  }
  return { text: out, applied };
}

/**
 * What the brain reads for one spoken turn: the words heard, plus a note of
 * learned corrections applied and words the speech model was unsure of.
 */
export function brainTurnText(heard: string, notes: { applied: VoiceCallCorrection[]; unsure: string[] }): string {
  const parts = [heard];
  if (notes.applied.length > 0) {
    parts.push(`[Speech-to-text note: corrected known mis-hearings: ${notes.applied.map((item) => `"${item.heard}" to "${item.meant}"`).join(", ")}.]`);
  }
  if (notes.unsure.length > 0) {
    parts.push(`[Speech-to-text note: not sure it heard these words right: ${notes.unsure.map((word) => `"${word}"`).join(", ")}.]`);
  }
  return parts.join("\n");
}

/** Adds or replaces a learned correction, newest first, within the cap. */
export function withCorrection(existing: VoiceCallCorrection[], next: VoiceCallCorrection): VoiceCallCorrection[] {
  const heard = cleanTerm(next.heard);
  const meant = cleanTerm(next.meant);
  if (!heard || !meant || heard.toLowerCase() === meant.toLowerCase()) return existing;
  const rest = existing.filter((item) => item.heard.trim().toLowerCase() !== heard.toLowerCase());
  return [{ heard, meant }, ...rest].slice(0, VOICE_CALL_CORRECTIONS_MAX);
}

/** The glossary section of the brain's system prompt. */
export function vocabularyPrompt(vocabulary: VoiceVocabulary): string {
  const lines = [
    "Speech-to-text can mis-hear names and jargon, especially names it has never seen. Treat what you are told the person said as a best guess.",
    "If a word looks wrong, or a speech-to-text note says it was unsure, compare it with the glossary below and with what GSAM knows (search if needed). When one name is the obvious match, go with it and say the right name back naturally, for example \"Strata Freight, got it.\" When it matters and no match is clear, ask a quick question before acting.",
    "When the person corrects a word you mis-heard, or confirms that an unclear word meant a known name, call remember_term with what was heard and what they meant, so the next call gets it right. Do not mention the tool.",
  ];
  if (vocabulary.glossary.length > 0) lines.push(`Glossary of this company's names and terms: ${vocabulary.glossary.join("; ")}.`);
  if (vocabulary.corrections.length > 0) {
    lines.push(`Known mis-hearings: ${vocabulary.corrections.slice(0, 100).map((item) => `"${item.heard}" means "${item.meant}"`).join("; ")}.`);
  }
  return lines.join("\n");
}
