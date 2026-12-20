/**
 * One copy per skill name in a run (GRE-9261, register row 363): when an
 * agent's skill set holds a bundled skill and a company skill with the same
 * name, the run gets only the company skill. The company copy carries the
 * organisation's own rules (for `impeccable`, the brand comes first), so a
 * second, generic copy beside it lets a task follow the wrong one.
 */
const BUNDLED_SKILL_KEY_PREFIX = "paperclipai/paperclip/";

/**
 * The operational skill is never replaced: legacy adapters reach the control
 * plane through it, and its name versus a company copy is a separate decision
 * (register row 418).
 */
const NEVER_REPLACED_BUNDLED_SKILL_KEYS = new Set(["paperclipai/paperclip/paperclip"]);

export function isBundledSkillKey(key: string): boolean {
  return key.trim().toLowerCase().startsWith(BUNDLED_SKILL_KEY_PREFIX);
}

/** The skill name a key mounts under: its last segment, lowercased. */
export function skillNameFromKey(key: string): string {
  const normalized = key.trim().toLowerCase();
  return normalized.slice(normalized.lastIndexOf("/") + 1);
}

/**
 * Map each bundled key in `keys` that a non-bundled key of the same name
 * replaces to the key that replaces it. Bundled keys with no same-named
 * company skill are not in the map and stay in the run.
 */
export function findReplacedBundledSkills(keys: Iterable<string>): Map<string, string> {
  const companyKeyByName = new Map<string, string>();
  const bundledKeys: string[] = [];
  for (const key of keys) {
    if (isBundledSkillKey(key)) bundledKeys.push(key);
    else if (!companyKeyByName.has(skillNameFromKey(key))) companyKeyByName.set(skillNameFromKey(key), key);
  }
  const replaced = new Map<string, string>();
  for (const key of bundledKeys) {
    if (NEVER_REPLACED_BUNDLED_SKILL_KEYS.has(key.trim().toLowerCase())) continue;
    const replacement = companyKeyByName.get(skillNameFromKey(key));
    if (replacement) replaced.set(key, replacement);
  }
  return replaced;
}

/** `keys` without the bundled skills a same-named company skill replaces. */
export function dropReplacedBundledSkills(keys: string[]): string[] {
  const replaced = findReplacedBundledSkills(keys);
  return replaced.size === 0 ? keys : keys.filter((key) => !replaced.has(key));
}
