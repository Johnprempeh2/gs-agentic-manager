import { useEffect, useId, useMemo, useRef } from "react";
import { resolveAgentAppearance, type AgentAppearance, type AgentAvatarSize, type CharacterState } from "@greatstone/shared";
import { renderGemSvg } from "@greatstone/shared/gem-avatar";
import { cn } from "@/lib/utils";
import { followPointer } from "@/lib/pointer-follow";

export type AvatarAgent = { id?: string; name?: string; appearance?: AgentAppearance | null; avatarUrl?: string | null };
export const avatarSizeClasses: Record<AgentAvatarSize, string> = {
  16: "size-4", 20: "size-5", 24: "size-6", 32: "size-8", 40: "size-10", 48: "size-12",
  64: "size-16", 96: "size-24", 128: "size-32", 256: "size-64", 512: "size-128",
};
export interface AgentAvatarProps {
  agent?: AvatarAgent | null;
  appearance?: AgentAppearance | null;
  size?: AgentAvatarSize;
  name?: string;
  label?: string;
  pose?: CharacterState;
  muted?: boolean;
  /** Look towards the mouse pointer. On by default from 24px up; tiny avatars stay still. */
  follow?: boolean;
  className?: string;
}
/**
 * An agent's gem, drawn inline so its face can follow the pointer. The SVG is
 * built from the validated appearance only (enum ids and fixed colours), never
 * from free text, so it is safe to inline.
 */
export function AgentAvatar({ agent, appearance, size = 24, label, pose = "rest", muted = false, follow, className }: AgentAvatarProps) {
  const identity = resolveAgentAppearance(appearance ?? agent?.appearance, agent?.id);
  const prefix = `gem${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  // One object per drawn gem, not per render: React 19 re-sets innerHTML
  // whenever the dangerouslySetInnerHTML object changes identity, which
  // rebuilt every avatar's SVG on each re-render of a long task thread (GRE-9262).
  const html = useMemo(
    () => ({ __html: renderGemSvg(identity, size, 1, pose, muted, { idPrefix: prefix, live: true }) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- identity is a fresh object each render; its fields are the key.
    [identity.paletteId, identity.gemStyle, identity.gemCut, size, pose, muted, prefix],
  );
  const ref = useRef<HTMLSpanElement>(null);
  const following = follow ?? size >= 24;
  useEffect(() => (following && ref.current ? followPointer(ref.current) : undefined), [following]);
  return (
    <span ref={ref} data-slot="agent-avatar" data-gem-style={identity.gemStyle} data-gem-cut={identity.gemCut}
      className={cn("relative inline-flex shrink-0 items-center justify-center align-middle [&>svg]:size-full", avatarSizeClasses[size], className)}
      role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}
      dangerouslySetInnerHTML={html} />
  );
}
