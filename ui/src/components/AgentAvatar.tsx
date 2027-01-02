import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AGENT_GEM_CUTS, agentGemMark, agentGemWear, agentPhoto, agentPictureUrl, gemAppearance, resolveAgentAppearance, type AgentAppearance, type AgentAvatarSize, type CharacterState } from "@greatstone/shared";
import { renderGemFrontSvg } from "@greatstone/shared/gem-art";
import { renderGemSvg } from "@greatstone/shared/gem-avatar";
import { agentAvatarUrl } from "@/lib/agent-avatar-url";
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
 * An agent's own photo, or its gem. The gem: the server's picture of the 3D stone, with its front (face
 * or symbol) drawn inline on top so that it can follow the pointer. The flat
 * style, and any gem whose picture cannot be loaded, is drawn inline whole.
 * The SVG is built from the validated appearance only (enum ids and fixed
 * colours), never from free text, so it is safe to inline.
 */
export function AgentAvatar({ agent, appearance, size = 24, label, pose = "rest", muted = false, follow, className }: AgentAvatarProps) {
  const identity = resolveAgentAppearance(appearance ?? agent?.appearance, agent?.id);
  const { paletteId, gemStyle, gemCut } = identity, mark = agentGemMark(identity), wears = agentGemWear(identity);
  const prefix = `gem${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const picture = gemStyle === "flat" ? null : agentAvatarUrl({ schemaVersion: 1, characterVersion: "gem-v2", paletteId, gemStyle, gemCut, mark: "none", wears }, size, 2, "rest", muted);
  const [failed, setFailed] = useState<{ picture: string; times: number; waiting: boolean } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const stone = failed?.waiting && failed.picture === picture ? null : picture;
  useEffect(() => {
    // The server answers "later" when it has many new gems to draw at once.
    if (!failed?.waiting || failed.times > 3) return;
    const timer = setTimeout(() => setFailed({ ...failed, waiting: false }), 5000 * failed.times);
    return () => clearTimeout(timer);
  }, [failed]);
  // One object per drawn gem, not per render: React 19 re-sets innerHTML
  // whenever the dangerouslySetInnerHTML object changes identity, which
  // rebuilt every avatar's SVG on each re-render of a long task thread (GRE-9262).
  const html = useMemo(
    () => ({
      __html: stone
        ? renderGemFrontSvg(identity, size, pose, muted)
        : renderGemSvg(gemAppearance(paletteId, gemStyle, AGENT_GEM_CUTS.find((cut) => cut === gemCut)), size, 1, pose, muted, { idPrefix: prefix, live: true }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- identity is a fresh object each render; its fields are the key.
    [paletteId, gemStyle, gemCut, mark, wears, size, pose, muted, prefix, stone],
  );
  const ref = useRef<HTMLSpanElement>(null);
  const following = follow ?? size >= 24;
  const photo = agentPhoto(identity);
  const [lostPhoto, setLostPhoto] = useState<string | null>(null);
  const showsPhoto = photo !== undefined && photo !== lostPhoto;
  useEffect(() => (following && ref.current ? followPointer(ref.current) : undefined), [following, showsPhoto]);
  if (showsPhoto) {
    return (
      <span data-slot="agent-avatar" data-photo={photo} className={cn("relative inline-flex shrink-0 align-middle", avatarSizeClasses[size], className)}
        role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
        <img src={agentPictureUrl(identity)} alt="" draggable={false} decoding="async" className={cn("size-full rounded-full object-cover", muted && "opacity-60 grayscale")} onError={() => setLostPhoto(photo)} />
      </span>
    );
  }
  return (
    <span ref={ref} data-slot="agent-avatar" data-gem-style={gemStyle} data-gem-cut={gemCut} data-gem-mark={mark}
      className={cn("relative inline-flex shrink-0 items-center justify-center align-middle", avatarSizeClasses[size], className)}
      role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <span className="relative size-full" style={stone ? { transform: "rotate(var(--gem-tilt, 0deg))", transition: "transform .3s ease-out" } : undefined}>
        {stone ? <img src={stone} alt="" draggable={false} decoding="async" className="absolute inset-0 size-full max-w-none" onLoad={() => setLoaded(true)} onError={() => setFailed((last) => ({ picture: stone, times: last?.picture === stone ? last.times + 1 : 1, waiting: true }))} /> : null}
        {/* The face waits for its stone. */}
        <span className={cn("absolute inset-0 [&>svg]:size-full", stone && !loaded && "opacity-0")} dangerouslySetInnerHTML={html} />
      </span>
    </span>
  );
}
