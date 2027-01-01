/** What one person wants to hear about in one company, and when (all hours are local). */
export interface NotificationPreferences {
  /** Decisions that need you (approvals, reviews, questions). */
  decisions: boolean;
  /** Tasks someone gives to you. */
  assignedTasks: boolean;
  /** New messages in team chats you are in. */
  teamChat: boolean;
  /** A task you asked for was finished by an agent or a teammate. */
  finishedWork: boolean;
  dealsClosed: boolean;
  /** An agent stopped on a problem and has not started again by itself. */
  agentStuck: boolean;
  /** One message each morning: what needs you, what got done, what is stuck. */
  morningSummary: boolean;
  /** Local hour (0 to 23) the morning summary goes out. */
  morningSummaryHour: number;
  /** One message each evening: what got done today and what still needs you. */
  eveningSummary: boolean;
  /** Local hour (0 to 23) the evening wrap-up goes out. */
  eveningSummaryHour: number;
  /** "This week at ..." on Monday mornings, at the morning summary hour. */
  weeklyReport: boolean;
  /** Quiet hours, start inclusive and end exclusive. Both null means none. */
  quietHoursStart: number | null;
  quietHoursEnd: number | null;
  /** Nothing goes out on Saturday or Sunday; what arrives is held until Monday. */
  quietWeekends: boolean;
  /** IANA time zone the hours are read in. */
  timeZone: string;
  /**
   * Nothing goes to the phone before this time (ISO); null means not paused.
   * What arrives meanwhile is held and goes out once the pause ends.
   */
  pausedUntil: string | null;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  decisions: true,
  assignedTasks: true,
  teamChat: true,
  finishedWork: true,
  dealsClosed: true,
  agentStuck: true,
  morningSummary: true,
  morningSummaryHour: 8,
  eveningSummary: false,
  eveningSummaryHour: 18,
  weeklyReport: false,
  quietHoursStart: null,
  quietHoursEnd: null,
  quietWeekends: false,
  timeZone: "Europe/London",
  pausedUntil: null,
};

/** One task line in the morning summary. */
export interface MorningSummaryTask {
  id: string;
  identifier: string | null;
  title: string;
  /** Set on "due today" lines: the date it is due (YYYY-MM-DD), earlier than today when late. */
  dueDate?: string | null;
  /** Where the line opens when it is not a task, such as a pipeline deal. */
  href?: string | null;
}

/** One client deal won or lost, in the morning summary. */
export interface MorningSummaryDeal {
  id: string;
  pipelineId: string;
  title: string;
  outcome: "won" | "lost";
}

/** What needs you, what the agents finished and what is stuck, for one person in one company. */
export interface MorningSummary {
  companyId: string;
  generatedAt: string;
  /** Start of the "finished" window: 24 hours before `generatedAt`. */
  since: string;
  needsYou: { count: number; items: MorningSummaryTask[] };
  /** Open tasks due today in the person's time zone, and any that are late. */
  dueToday: { count: number; items: MorningSummaryTask[] };
  finished: { count: number; items: MorningSummaryTask[] };
  stuck: { count: number; items: MorningSummaryTask[] };
  /** Tasks an agent is working on right now. Optional: older servers do not send it. */
  workingNow?: { count: number; items: MorningSummaryTask[] };
  /** Client deals won or lost since `since`, newest first. Optional: older servers do not send it. */
  deals?: { won: number; lost: number; items: MorningSummaryDeal[] };
  /**
   * Open deals imported from Pipedrive whose next step is due today or late,
   * by the person's own date. Optional: older servers do not send it.
   */
  dealNextSteps?: { count: number; items: MorningSummaryTask[] };
  /** Open tasks due tomorrow by the person's own date. Sent only for "Today so far" (the evening wrap-up). */
  dueTomorrow?: { count: number; items: MorningSummaryTask[] };
  /**
   * Where the person left off (GRE-2668): their live handoff, shared by
   * Claude Code, ChatGPT and GSAM. Sent only when they have one.
   */
  handoff?: MorningSummaryHandoff;
}

export interface MorningSummaryHandoff {
  focus: { text: string; by: string; at: string } | null;
  threadCount: number;
  threads: Array<{ key: string; refs: string[]; title: string; state: string; next: string; by: string }>;
  waiting: string | null;
  lastTool: { by: string; at: string; doing: string } | null;
  /** Parts of the handoff changed since `since`, by any tool. */
  changesSince: number;
}

/** One notification that reached the person's phones (the recent notifications list). */
export interface RecentNotification {
  id: string;
  title: string;
  body: string;
  /** Where tapping it went. */
  url: string;
  sentAt: string;
}

/**
 * The daily brief shown at the top of the phone app on the first open each
 * day: what needs you, what finished since you last opened the app, and what
 * is stuck. `brief` is null when it was dismissed today.
 */
export interface DailyBrief {
  companyId: string;
  /** The person's local date (YYYY-MM-DD) the brief is for. */
  localDate: string;
  /** Start of the "finished" window: the open before today's first, or 24 hours ago on a first ever open. */
  since: string;
  brief: {
    needsYou: { count: number; items: MorningSummaryTask[] };
    finished: { count: number; items: MorningSummaryTask[] };
    /** Tasks blocked, or in progress with no change for 24 hours. */
    stuck: { count: number; items: MorningSummaryTask[] };
  } | null;
}
