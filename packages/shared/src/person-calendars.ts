import { z } from "zod";

/**
 * Meeting autopilot (ideas lab, 11 Dec 2026): a person's private calendar link,
 * read every 15 minutes, so Everest briefs them before each meeting and offers
 * the follow-up after it.
 */
export const connectPersonCalendarSchema = z.object({
  /** The person whose calendar it is. */
  userId: z.string().trim().min(1).max(128),
  /** The private iCal link: Google "Secret address in iCal format", Outlook "ICS" publish link, or webcal://. */
  url: z
    .string()
    .trim()
    .max(2000)
    .refine((value) => /^(https?|webcal):\/\/[^\s]+$/i.test(value), "url must be an https or webcal link to an .ics calendar"),
  label: z.string().trim().min(1).max(80).optional(),
  /** Minutes before a meeting to brief them (0 to 120, default 15). */
  leadMinutes: z.number().int().min(0).max(120).optional(),
  /** Offer the follow-up after each meeting (default true). */
  followUps: z.boolean().optional(),
});
export type ConnectPersonCalendar = z.infer<typeof connectPersonCalendarSchema>;

export interface CalendarMeeting {
  key: string;
  title: string;
  start: string;
  end: string;
  location: string | null;
  url: string | null;
  organizer: { name: string | null; email: string | null } | null;
  attendees: Array<{ name: string | null; email: string | null }>;
  description: string | null;
}

export interface PersonCalendar {
  id: string;
  userId: string;
  agentId: string;
  label: string;
  /** Where the link points, without the secret part. */
  source: string;
  leadMinutes: number;
  followUps: boolean;
  status: "active" | "failing";
  lastFetchedAt: string | null;
  lastError: string | null;
  upcoming: number;
  createdAt: string;
}
