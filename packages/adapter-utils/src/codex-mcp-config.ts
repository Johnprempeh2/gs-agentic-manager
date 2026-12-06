// A GS Agentic Manager-managed Codex home is seeded from the user's own
// ~/.codex/config.toml. Any [mcp_servers.*] there would start inside agent runs
// with the run's tokens in their env (GRE-7174), so managed homes drop them.
// Only GS Agentic Manager's own managed block adds servers back.

/** Marks the block codex-local writes for governed MCP gateways. */
export const CODEX_MANAGED_MCP_BLOCK_START = "# BEGIN PAPERCLIP MANAGED MCP";
export const CODEX_MANAGED_MCP_BLOCK_END = "# END PAPERCLIP MANAGED MCP";

const MCP_SERVERS_TABLE_HEADER = /^\s*\[\[?\s*mcp_servers\s*[.\]]/;
const MCP_SERVERS_ROOT_KEY = /^\s*mcp_servers\s*[.=]/;
const TABLE_HEADER = /^\s*\[/;
const MCP_SERVER_NAME = /^\s*\[\[?\s*mcp_servers\s*\.\s*(?:"([^"]+)"|'([^']+)'|([^\].\s#]+))/;

// Net open brackets/braces on a line, ignoring quoted strings and comments, so
// a multi-line array value is not mistaken for a table header.
function bracketDelta(line: string): number {
  let delta = 0;
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "#") break;
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "[" || ch === "{") delta += 1;
    else if (ch === "]" || ch === "}") delta -= 1;
  }
  return delta;
}

/**
 * Removes every MCP server from a Codex config.toml: `[mcp_servers.*]` tables
 * (with their sub-tables) and root-level `mcp_servers` keys. Everything else
 * is kept as written, including GS Agentic Manager's own managed block (another
 * lane sharing the home may have just written it). Returns the names removed.
 */
export function stripCodexMcpServers(config: string): { config: string; removed: string[] } {
  const kept: string[] = [];
  const removed = new Set<string>();
  let depth = 0;
  let atRoot = true;
  let inMcpTable = false;
  let dropping = false;
  let inManagedBlock = false;
  for (const line of config.split("\n")) {
    if (line.trim() === CODEX_MANAGED_MCP_BLOCK_START) inManagedBlock = true;
    if (inManagedBlock) {
      kept.push(line);
      if (line.trim() === CODEX_MANAGED_MCP_BLOCK_END) {
        inManagedBlock = false;
        atRoot = false;
        inMcpTable = false;
        dropping = false;
        depth = 0;
      }
      continue;
    }
    if (depth === 0 && TABLE_HEADER.test(line)) {
      atRoot = false;
      inMcpTable = MCP_SERVERS_TABLE_HEADER.test(line);
      if (inMcpTable) {
        const match = MCP_SERVER_NAME.exec(line);
        const name = match?.[1] ?? match?.[2] ?? match?.[3];
        if (name) removed.add(name.trim());
      } else {
        kept.push(line);
      }
      continue;
    }
    if (depth === 0) {
      dropping = inMcpTable || (atRoot && MCP_SERVERS_ROOT_KEY.test(line));
      if (dropping && atRoot) {
        const name = /^\s*mcp_servers\s*\.\s*(?:"([^"]+)"|'([^']+)'|([^.=\s]+))/.exec(line);
        removed.add((name?.[1] ?? name?.[2] ?? name?.[3] ?? "mcp_servers").trim());
      }
    }
    depth = Math.max(0, depth + bracketDelta(line));
    if (!dropping) kept.push(line);
  }
  return { config: kept.join("\n"), removed: [...removed] };
}
