import { resolveAgentAppearance, type AgentAppearance } from "@greatstone/shared";
import { cn } from "@/lib/utils";
import { AgentAvatar } from "../AgentAvatar";

export interface OnboardingCharacterProps {
  appearance: AgentAppearance;
  /** Review is the first step where an agent exists; that is where it wakes. */
  awake: boolean;
  className?: string;
}

/**
 * The onboarding hero: a gray, dozing gem while the agent is being
 * specified, which takes its colour and wakes on Review. The coloured gem
 * fades in over the gray one; reduced motion skips the fade.
 */
export function OnboardingCharacter({ appearance, awake, className }: OnboardingCharacterProps) {
  const identity = resolveAgentAppearance(appearance);
  const layer = "absolute inset-0 transition-opacity duration-700 ease-out motion-reduce:transition-none";
  return (
    <div className={cn("relative", className)} data-slot="onboarding-character" data-awake={awake ? "true" : "false"}>
      <AgentAvatar
        appearance={identity}
        size={256}
        pose="sleepy"
        muted
        follow={false}
        label={awake ? undefined : "Your agent, asleep"}
        className={cn(layer, "size-full", awake ? "opacity-0" : "opacity-100")}
      />
      <AgentAvatar
        appearance={identity}
        size={256}
        pose="rest"
        label={awake ? "Your agent" : undefined}
        className={cn(layer, "size-full", awake ? "opacity-100" : "opacity-0")}
      />
    </div>
  );
}
