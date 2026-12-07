import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { TypingDots } from "@/components/ConversationList";
import { cn } from "@/lib/utils";
import { AgentAvatar, type AvatarAgent } from "../AgentAvatar";
import type { TaskChatItem } from "./task-chat-model";
import { toolTaxonomy } from "./tool-taxonomy";

/** The tool the agent is using right now, if any: the newest call still running. */
export function currentTypingTool(items: readonly TaskChatItem[]): { icon: ReturnType<typeof toolTaxonomy>["icon"]; label: string } | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item.kind !== "tool") continue;
    if (item.status !== "in_progress" && item.status !== "pending") return null;
    const entry = toolTaxonomy(item.rawName ?? item.name);
    return { icon: entry.icon, label: entry.verbLabel };
  }
  return null;
}

/**
 * Messages (John, 7 Dec 2026): while an agent works on a reply in a chat it
 * types, like a person would. The bubble shows the icon of the tool it is
 * using; tapping it opens the details of what it is doing.
 */
export function TaskChatTypingTurn({
  agentName,
  agent,
  items,
  details,
  forceOpen = false,
}: {
  agentName?: string | null;
  agent?: AvatarAgent;
  items: readonly TaskChatItem[];
  /** The full run view, shown when the bubble is tapped. */
  details: ReactNode;
  /** Keep the details open, such as when the agent asks a question mid-run. */
  forceOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const tool = currentTypingTool(items);
  const ToolIcon = tool?.icon;
  const name = agentName ?? "The agent";
  const expanded = open || forceOpen;
  return (
    <div className="flex min-w-0 flex-col gap-1" data-testid="task-chat-typing-turn">
      <div className="flex items-end gap-2 px-1">
        <AgentAvatar agent={agent} name={name} size={24} />
        <button
          type="button"
          className={cn(
            "flex min-h-9 items-center gap-2 rounded-2xl rounded-bl-sm border border-border/60 bg-muted px-3.5 py-2 text-foreground outline-none transition-colors hover:bg-muted/80 focus-visible:ring-2 focus-visible:ring-ring",
          )}
          aria-expanded={expanded}
          aria-label={`${name} is typing${tool ? ` (${tool.label.toLowerCase()})` : ""}. ${expanded ? "Hide" : "Show"} what they are doing`}
          title={tool?.label}
          onClick={() => setOpen((value) => !value)}
          data-testid="task-chat-typing-bubble"
        >
          {ToolIcon ? (
            <ToolIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" data-testid="task-chat-typing-tool" />
          ) : null}
          <TypingDots className="text-muted-foreground" />
          <ChevronDown aria-hidden="true" className={cn("size-3 text-muted-foreground transition-transform", expanded && "rotate-180")} />
        </button>
      </div>
      <span role="status" className="sr-only">{name} is typing</span>
      {expanded ? <div className="min-w-0 pl-9" data-testid="task-chat-typing-details">{details}</div> : null}
    </div>
  );
}
