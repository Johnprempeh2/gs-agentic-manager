/**
 * iMessage shows text exactly as sent, so Markdown arrives as `**` stars and
 * `[label](url)` brackets. Turn it into phone text before a Photon send:
 * bold and headings become Unicode bold letters, links become `label: url`,
 * code marks are dropped. Text with no Markdown passes through unchanged.
 */

const BOLD_UPPER = 0x1d5d4; // MATHEMATICAL SANS-SERIF BOLD CAPITAL A
const BOLD_LOWER = 0x1d5ee; // MATHEMATICAL SANS-SERIF BOLD SMALL A
const BOLD_DIGIT = 0x1d7ec; // MATHEMATICAL SANS-SERIF BOLD DIGIT ZERO

export function toUnicodeBold(text: string): string {
  let output = "";
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code >= 65 && code <= 90) output += String.fromCodePoint(BOLD_UPPER + code - 65);
    else if (code >= 97 && code <= 122) output += String.fromCodePoint(BOLD_LOWER + code - 97);
    else if (code >= 48 && code <= 57) output += String.fromCodePoint(BOLD_DIGIT + code - 48);
    else output += char;
  }
  return output;
}

/** Absolute http(s) links stay; app-relative links resolve against the public URL or drop. */
function resolveLink(url: string, publicBaseUrl: string | null): string | null {
  const target = url.trim().replace(/^<(.*)>$/, "$1");
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return target;
  if (!target.startsWith("/") || target.startsWith("//") || !publicBaseUrl) return null;
  try {
    return new URL(target, publicBaseUrl).toString();
  } catch {
    return null;
  }
}

// Placeholders use Private Use Area characters so bolding never touches them.
const SLOT_OPEN = "";
const SLOT_CLOSE = "";
const SLOT_BASE = 0xe100;
const SLOT_RE = /([-])/g;

function convertInline(line: string, publicBaseUrl: string | null): string {
  const slots: string[] = [];
  const hold = (value: string) => {
    slots.push(value);
    return `${SLOT_OPEN}${String.fromCharCode(SLOT_BASE + slots.length - 1)}${SLOT_CLOSE}`;
  };
  let text = line
    .replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_m, _ticks, code: string) =>
      hold(code.trim() ? code.replace(/^ (.*) $/, "$1") : code),
    )
    .replace(/\\([\\`*_[\]()#+\-.!~>])/g, (_m, char: string) => hold(char))
    .replace(/<(https?:\/\/[^\s>]+)>/g, (_m, url: string) => hold(url))
    .replace(
      /!?\[([^\]\n]*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+"[^"]*")?\)/g,
      (_m, label: string, url: string) => {
        const target = resolveLink(url, publicBaseUrl);
        const visible = label.trim();
        if (!target) return visible;
        if (!visible || visible === target) return hold(target);
        return `${visible}: ${hold(target)}`;
      },
    );
  text = text
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, (_m, inner: string) => toUnicodeBold(inner))
    .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, (_m, lead: string, inner: string) => lead + toUnicodeBold(inner))
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
    .replace(/(^|[^\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/g, "$1$2");
  return text.replace(SLOT_RE, (_m, slot: string) => slots[slot.charCodeAt(0) - SLOT_BASE] ?? "");
}

export function markdownToPhoneText(
  markdown: string,
  options: { publicBaseUrl?: string | null } = {},
): string {
  const publicBaseUrl = options.publicBaseUrl?.trim() || null;
  const lines = markdown.split("\n");
  const output: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
      else output.push(line);
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+\s*)?$/.exec(line);
    if (heading) {
      // Bold through the inline pass so a link in a heading keeps a plain URL.
      const title = heading[1].replace(/\*\*/g, "");
      output.push(title ? convertInline(`**${title}**`, publicBaseUrl) : "");
      continue;
    }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (bullet && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      output.push(`${bullet[1]}• ${convertInline(bullet[2], publicBaseUrl)}`);
      continue;
    }
    output.push(convertInline(line, publicBaseUrl));
  }
  return output.join("\n");
}
