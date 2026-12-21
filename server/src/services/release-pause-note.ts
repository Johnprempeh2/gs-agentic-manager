// The release queue's pause note (GRE-9402, register row 389). After a
// release it tells each task it paused why the work stopped. It used to be a
// comment with the board key, so it showed as John's direction and woke the
// assignee as a person's comment; agents then answered it. Now it is a system
// note: no user, no agent, no wake. The queue wakes a stopped run itself with
// a `release_resumed` wake.
import { and, eq } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { issueComments, issues } from "@greatstone/db";
import { issueService } from "./issues.js";

/** A release label: a live-… or rc-… tag, or a short commit. Nothing else reaches the note. */
export const RELEASE_PAUSE_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export const releasePauseNoteBody = (label: string) => `Paused for release ${label}; resuming.`;

/** One note per task and release, so a retry by the next worker does not post it again. */
export const releasePauseNoteRequestId = (label: string) => `release-pause:${label}`;

/**
 * Posts the pause note on `issueId` as a system note, once per label. The text
 * is fixed here, so a caller cannot post other words as the system.
 */
export async function postReleasePauseNote(db: Db, input: { issueId: string; label: string }) {
  const clientRequestId = releasePauseNoteRequestId(input.label);
  const body = releasePauseNoteBody(input.label);
  return db.transaction(async (tx) => {
    await tx.select({ id: issues.id }).from(issues).where(eq(issues.id, input.issueId)).for("no key update");
    const [existing] = await tx
      .select()
      .from(issueComments)
      .where(and(
        eq(issueComments.issueId, input.issueId),
        eq(issueComments.authorType, "system"),
        eq(issueComments.clientRequestId, clientRequestId),
      ))
      .limit(1);
    if (existing) return { comment: existing, posted: false };
    const comment = await issueService(db).addComment(
      input.issueId,
      body,
      {},
      {
        authorType: "system",
        clientRequestId,
        presentation: { kind: "system_notice", tone: "info", title: body, detailsDefaultOpen: false, density: "compact" },
      },
      tx,
    );
    return { comment, posted: true };
  });
}
