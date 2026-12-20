// POST /api/issues/:id/release-pause-note (GRE-9402): the release queue posts
// "Paused for release <label>; resuming." on a task it paused, as a system note
// that names no person and wakes no one. Instance admins only (the queue uses
// the board key on the PC): the note shows as the system, so no one else may
// post it. The words are fixed by the server; the caller sends only the label.
import { Router } from "express";
import type { Db } from "@greatstone/db";
import { unprocessable } from "../errors.js";
import { issueService } from "../services/issues.js";
import { logActivity } from "../services/activity-log.js";
import { RELEASE_PAUSE_LABEL, postReleasePauseNote } from "../services/release-pause-note.js";
import { assertInstanceAdmin, getAccessibleResource } from "./authz.js";

export function releasePauseNoteRoutes(db: Db) {
  const router = Router();
  const issues = issueService(db);

  router.post("/issues/:id/release-pause-note", async (req, res) => {
    assertInstanceAdmin(req);
    const label = req.body?.label;
    if (typeof label !== "string" || !RELEASE_PAUSE_LABEL.test(label)) {
      throw unprocessable("label must be a release tag or commit (letters, digits, '.', '_' or '-')");
    }
    const issue = await getAccessibleResource(req, res, issues.getById(req.params.id as string), "Issue not found");
    if (!issue) return;
    const { comment, posted } = await postReleasePauseNote(db, { issueId: issue.id, label });
    if (posted) {
      // Who asked is kept in the activity log; the note itself has no author.
      await logActivity(db, {
        companyId: issue.companyId,
        actorType: "user",
        actorId: req.actor.userId ?? "board",
        action: "issue.release_pause_note_posted",
        entityType: "issue",
        entityId: issue.id,
        details: { commentId: comment.id, identifier: issue.identifier, label },
      });
    }
    res.status(posted ? 201 : 200).json(comment);
  });

  return router;
}
