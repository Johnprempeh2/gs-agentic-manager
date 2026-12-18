/**
 * Voice notes left as a task comment, from the phone app or the board
 * (GRE-9045). Agents cannot listen to audio, so the words are written into the
 * comment the note belongs to, the same way as phone chat voice notes
 * (GRE-8691). When no words come out, the comment says so in one line. The
 * audio stays attached.
 */
import { and, asc, eq, like } from "drizzle-orm";
import { assets, issueAttachments, issueComments } from "@greatstone/db";
import type { Db } from "@greatstone/db";
import { logger } from "../middleware/logger.js";
import type { StorageService } from "../storage/types.js";
import { withUntranscribedVoiceNote, withVoiceNoteTranscript } from "./voice-calls/voice-notes.js";

export type TranscribeVoiceNote = (audio: Buffer, contentType: string) => Promise<string | null>;

/** At most this many notes on one comment are written out. */
const MAX_NOTES_PER_COMMENT = 3;

/**
 * Writes out every audio attachment on the comment. Safe to run more than
 * once: a comment that already carries a transcript is left alone.
 */
export async function transcribeCommentVoiceNotes(
  db: Db,
  storage: StorageService,
  transcribe: TranscribeVoiceNote | undefined,
  input: { companyId: string; commentId: string },
): Promise<void> {
  try {
    const audio = await db
      .select({ objectKey: assets.objectKey, contentType: assets.contentType })
      .from(issueAttachments)
      .innerJoin(assets, eq(assets.id, issueAttachments.assetId))
      .where(and(
        eq(issueAttachments.companyId, input.companyId),
        eq(issueAttachments.issueCommentId, input.commentId),
        like(assets.contentType, "audio/%"),
      ))
      .orderBy(asc(issueAttachments.createdAt), asc(issueAttachments.id));
    if (audio.length === 0) return;

    const transcripts: string[] = [];
    for (const file of transcribe ? audio.slice(0, MAX_NOTES_PER_COMMENT) : []) {
      try {
        const object = await storage.getObject(input.companyId, file.objectKey);
        const chunks: Buffer[] = [];
        for await (const chunk of object.stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const text = await transcribe!(Buffer.concat(chunks), file.contentType);
        if (text?.trim()) transcripts.push(text.trim());
      } catch (error) {
        logger.warn(
          { commentId: input.commentId, contentType: file.contentType, error: error instanceof Error ? error.message : String(error) },
          "comment voice note could not be transcribed",
        );
      }
    }

    const [comment] = await db
      .select({ body: issueComments.body })
      .from(issueComments)
      .where(and(eq(issueComments.id, input.commentId), eq(issueComments.companyId, input.companyId)));
    if (!comment) return;
    const body = transcripts.length > 0
      ? withVoiceNoteTranscript(comment.body, transcripts)
      : withUntranscribedVoiceNote(comment.body);
    if (body === comment.body) return;
    // Only if nobody edited the comment while the note was being written out.
    await db
      .update(issueComments)
      .set({ body, updatedAt: new Date() })
      .where(and(
        eq(issueComments.id, input.commentId),
        eq(issueComments.companyId, input.companyId),
        eq(issueComments.body, comment.body),
      ));
  } catch (error) {
    logger.warn(
      { commentId: input.commentId, error: error instanceof Error ? error.message : String(error) },
      "comment voice note could not be written out",
    );
  }
}
