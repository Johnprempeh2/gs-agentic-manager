import type { PermissionKey } from "./constants.js";

/** What each permission lets someone do, for a person who has to grant it. */
export const PERMISSION_KEY_LABELS: Record<PermissionKey, string> = {
  "agents:allowlist": "Limit which agents they work with",
  "agents:create": "Add new agents",
  "agents:configure": "Change agent settings",
  "agents:suggest-changes": "Suggest changes to agents",
  "skills:create": "Create and edit skills",
  "skills:suggest-changes": "Suggest changes to skills",
  "environments:manage": "Manage environments",
  "tools:admin": "Administer tools",
  "tools:manage_connections": "Manage tool connections",
  "tools:manage_profiles": "Manage tool profiles",
  "tools:view_audit": "See the tool usage log",
  "audit:view_agent_actions": "See what agents have done",
  "tools:use": "Use tools",
  "tools:manage_runtime": "Manage how tools run",
  "inbox:manage": "Manage the inbox",
  "users:invite": "Invite people",
  "users:manage_permissions": "Change what people can do",
  "tasks:assign": "Assign tasks",
  "tasks:assign_scope": "Assign tasks within a set area",
  "tasks:manage_active_checkouts": "Take over tasks that are in progress",
  "pipelines:cases": "Work cases in pipelines",
  "pipelines:write": "Administer pipelines",
  "joins:approve": "Approve requests to join",
  "memory:read": "Read organisation memory",
  "memory:contribute": "Add to organisation memory",
  "memory:approve": "Approve memory changes",
  "memory:correct": "Correct organisation memory",
  "memory:delete": "Delete from organisation memory",
  "memory:admin": "Manage organisation memory",
  "strategy:board_member": "See the strategy as a board member",
  "strategy:board_chair": "Chair the board",
  "intelligence:write": "Write intelligence reports",
  "reviews:override": "Approve or send back reviews on someone else's behalf",
  "website:view": "See the website's pages and content",
  "website:edit": "Edit website drafts",
  "website:publish": "Publish the website",
  "website:deploy": "Deploy the website to the public site",
  "website:commerce": "Change the website's catalogue, prices and invoices, and ask for refunds",
};

/** Plain words for a permission key, e.g. "tasks:assign" becomes "Assign tasks". */
export function permissionKeyLabel(value: unknown): unknown {
  if (typeof value !== "string" || !value.trim()) return value;
  const known = (PERMISSION_KEY_LABELS as Record<string, string>)[value];
  if (known) return known;
  const [area, ...rest] = value.split(":");
  const humanise = (part: string) => part.replace(/[_-]+/g, " ").trim();
  const head = humanise(area);
  const label = head.charAt(0).toUpperCase() + head.slice(1);
  const tail = humanise(rest.join(":"));
  return tail ? `${label}: ${tail}` : label;
}

/** The same inside a sentence: "May Quartz suggest changes to agents?" */
export function permissionKeyPhrase(key: string): string {
  const label = String(permissionKeyLabel(key));
  return label.charAt(0).toLowerCase() + label.slice(1);
}
