import { z } from "zod";

/**
 * Missions (John, 11 Dec 2026): when a person mentions a goal or an errand in
 * chat ("I need to apply for a Schengen visa"), Everest turns it into a ready
 * plan: steps with dates, what to gather, who does what, and how often it will
 * check in. The plan arrives as one card in the chat (or an APPROVE code by
 * text). On the person's yes GSAM sets it up at once: a mission task Everest
 * owns, a task per step, and scheduled check-ins until it is done.
 */
export const MISSION_APPROVAL_TYPE = "mission_plan" as const;
/** issues.origin_kind of the task a mission runs on. */
export const MISSION_ORIGIN_KIND = "mission" as const;

export const MISSION_CHECK_IN_CADENCES = ["daily", "every_2_days", "twice_weekly", "weekly"] as const;
export type MissionCheckInCadence = (typeof MISSION_CHECK_IN_CADENCES)[number];

/** Hours between check-ins for each cadence. */
export const MISSION_CHECK_IN_HOURS: Record<MissionCheckInCadence, number> = {
  daily: 24,
  every_2_days: 48,
  twice_weekly: 84,
  weekly: 168,
};

export const MISSION_MAX_STEPS = 20;
export const MISSION_MAX_CHECKLIST = 30;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-24");
const stepKey = z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "Use a short key like book-appointment");

export const missionStepSchema = z
  .object({
    /** Short id other steps use in `after`. */
    key: stepKey,
    title: z.string().trim().min(1).max(200),
    /** What to do and how, with links; becomes the step task's description. */
    detail: z.string().trim().max(4000).optional(),
    /** When this step should be done by. */
    dueDate: isoDate.optional(),
    /** "agent": an agent does it (research, drafting, booking forms); "person": only the person can (sign, attend, pay). */
    owner: z.enum(["agent", "person"]).default("agent"),
    /** The agent who does an agent step; leave out for the proposing agent. */
    agentId: z.string().uuid().optional(),
    /** The person who does a person step, when it is someone else (such as Ben signing); leave out for the person the mission is for. */
    userId: z.string().trim().min(1).max(128).optional(),
    /** Keys of earlier steps that must finish first. */
    after: z.array(stepKey).max(10).default([]),
  })
  .strict();
export type MissionStep = z.infer<typeof missionStepSchema>;

export const missionChecklistItemSchema = z
  .object({
    label: z.string().trim().min(1).max(200),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type MissionChecklistItem = z.infer<typeof missionChecklistItemSchema>;

export const proposeMissionSchema = z
  .object({
    /** The person the mission is for (from GET /agents/me/messages/people). */
    userId: z.string().trim().min(1).max(128),
    /** Short name, such as "Schengen visa for Paris in March". */
    title: z.string().trim().min(1).max(120),
    /** What done looks like, in one or two sentences. */
    outcome: z.string().trim().min(1).max(600),
    /** Why now, or what it unlocks; optional. */
    why: z.string().trim().max(600).optional(),
    /** The date it must be done by, when there is one. */
    targetDate: isoDate.optional(),
    steps: z.array(missionStepSchema).min(1).max(MISSION_MAX_STEPS),
    /** Documents and things to gather, such as "Passport valid 3 months past return". */
    checklist: z.array(missionChecklistItemSchema).max(MISSION_MAX_CHECKLIST).default([]),
    /** Research, costs, links and risks worth keeping with the mission (Markdown). */
    notes: z.string().trim().max(8000).optional(),
    /** How often the owning agent checks in with the person until it is done. */
    checkIn: z.enum(MISSION_CHECK_IN_CADENCES).default("every_2_days"),
    /** Your message above the card, in your own voice; a summary is written when left out. */
    message: z.string().trim().min(1).max(4000).optional(),
    /** Post in a group chat both of you are in instead of your direct chat. */
    chatId: z.string().uuid().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.steps.forEach((step, index) => {
      if (seen.has(step.key)) {
        ctx.addIssue({ code: "custom", path: ["steps", index, "key"], message: `Step key "${step.key}" is used twice` });
      }
      for (const before of step.after) {
        if (!seen.has(before)) {
          ctx.addIssue({
            code: "custom",
            path: ["steps", index, "after"],
            message: `"${before}" must be the key of an earlier step`,
          });
        }
      }
      seen.add(step.key);
    });
  });
export type ProposeMission = z.infer<typeof proposeMissionSchema>;

/** What the approval card carries; the mission's state is kept on it too. */
export interface MissionPlanPayload extends Omit<ProposeMission, "message" | "chatId"> {
  /** Read by the generic approval card as its subject. */
  summary: string;
  /** The plan as plain text for a phone (iMessage/WhatsApp), where the card cannot show. */
  phoneText?: string;
  proposedByAgentId: string;
  /** Set once the mission is set up. */
  missionIssueId?: string;
  missionIdentifier?: string | null;
  stepIssueIds?: Record<string, string>;
  startedAt?: string;
  nextCheckInAt?: string;
  lastCheckInAt?: string;
  /** The chat and message that carry the card, so a typed "yes" there can start it. */
  chatIssueId?: string;
  cardCommentId?: string;
  /** Step keys whose completion the person has been told about. */
  notifiedDoneKeys?: string[];
  /** Person steps already reminded about as their due date came near. */
  remindedKeys?: string[];
  /** Paused by the person: no check-ins or reminders until pausedUntil (or until resumed). */
  pausedAt?: string | null;
  pausedUntil?: string | null;
  cancelledAt?: string | null;
}

/**
 * The person changes a running mission in words: "pause the visa until
 * January", "carry on", "drop it", "check in weekly instead".
 */
export const MISSION_UPDATE_ACTIONS = ["pause", "resume", "cancel", "check_in"] as const;
export const updateMissionSchema = z
  .object({
    action: z.enum(MISSION_UPDATE_ACTIONS),
    /** pause only: resume by itself on this date. Leave out to pause until resumed. */
    until: isoDate.optional(),
    /** check_in only: the new cadence. */
    checkIn: z.enum(MISSION_CHECK_IN_CADENCES).optional(),
    /** In their words, kept on the record. */
    reason: z.string().trim().max(500).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.action === "check_in" && !value.checkIn) {
      ctx.addIssue({ code: "custom", path: ["checkIn"], message: "Give the new check-in cadence." });
    }
    if (value.until && value.action !== "pause") {
      ctx.addIssue({ code: "custom", path: ["until"], message: "until is only for pause." });
    }
  });
export type UpdateMission = z.infer<typeof updateMissionSchema>;

/** The person typed yes instead of tapping: the agent passes their message. */
export const startMissionFromReplySchema = z
  .object({ commentId: z.string().uuid() })
  .strict();
export type StartMissionFromReply = z.infer<typeof startMissionFromReplySchema>;

export interface MissionProposalResult {
  approvalId: string;
  issueId: string;
  commentId: string;
}

export interface MissionStepSummary {
  key: string;
  title: string;
  owner: "agent" | "person";
  dueDate: string | null;
  issueId: string | null;
  identifier: string | null;
  status: string | null;
}

export interface MissionSummary {
  approvalId: string;
  status: "proposed" | "active" | "paused" | "done" | "cancelled" | "declined";
  title: string;
  outcome: string;
  targetDate: string | null;
  userId: string | null;
  agentId: string | null;
  missionIssueId: string | null;
  missionIdentifier: string | null;
  checkIn: MissionCheckInCadence;
  nextCheckInAt: string | null;
  /** Set while paused; null when paused until resumed. */
  pausedUntil: string | null;
  /** When the mission finished; done missions stay on the strip for a few days. */
  doneAt: string | null;
  stepsDone: number;
  stepsTotal: number;
  /** The first open step, by plan order. */
  nextStep: MissionStepSummary | null;
  steps: MissionStepSummary[];
  createdAt: string;
}
