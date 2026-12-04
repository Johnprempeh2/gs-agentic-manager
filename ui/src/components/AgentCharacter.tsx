import type { RefObject } from "react";
import type { CharacterState } from "@greatstone/shared";
import { AgentAvatar, type AgentAvatarProps } from "./AgentAvatar";

export interface AgentCharacterProps extends Omit<AgentAvatarProps, "pose" | "follow"> {
  state?: CharacterState;
  /** "still" keeps the gem from following the pointer. */
  motion?: "auto" | "still";
  /** Kept for callers; the gem follows the pointer anywhere on the page. */
  trackingRegion?: RefObject<HTMLElement | null>;
  trackingScope?: "region" | "page";
  followCursor?: boolean;
  followRotation?: boolean;
}
/**
 * The large agent portrait: the agent's gem in the mood for its state,
 * looking towards the pointer. (The old animated paperclip character is
 * retired; every agent is a gem.)
 */
export function AgentCharacter({ state = "idle", motion = "auto", followCursor = true, size = 256, trackingRegion: _region, trackingScope: _scope, followRotation: _rotation, ...props }: AgentCharacterProps) {
  return <AgentAvatar {...props} size={size} pose={state} follow={motion === "auto" && followCursor} />;
}
