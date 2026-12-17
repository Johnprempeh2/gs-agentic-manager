import { Router, type Request, type Response } from "express";
import type { Db } from "@greatstone/db";
import { updateChatSchema, type ChatDetail, type Issue } from "@greatstone/shared";
import { forbidden, unprocessable } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { requireEntitlementForWrites } from "../services/entitlements.js";
import { issueService, logActivity } from "../services/index.js";
import { chatService, toChat, type ChatRow } from "../services/chats.js";
import { assertCompanyAccess, assertChatWrite, chatRoleFor, getActorInfo, hasCompanyAccess } from "./authz.js";

// A chat by its own id (GRE-8959, step 1 of the chat redesign on GRE-296). The
// chat resolves to its issue: messages, cards and files still go through the
// issue routes, which apply the same owner-only write rule. Old task links
// keep working.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function chatRoutes(db: Db) {
  const router = Router();
  const chatsSvc = chatService(db);
  const issuesSvc = issueService(db);
  router.use("/chats", requireEntitlementForWrites(db, "enableAgentChat"));

  /** The chat and this request's role in it; one 404 for missing, other-company and private chats. */
  async function loadChat(req: Request, res: Response) {
    const id = req.params.chatId as string;
    const row = UUID_RE.test(id) ? await chatsSvc.getById(id) : null;
    if (!row || !hasCompanyAccess(req, row.companyId)) {
      res.status(404).json({ error: "Chat not found" });
      return null;
    }
    assertCompanyAccess(req, row.companyId);
    const role = chatRoleFor(req, row);
    const issue = role ? await issuesSvc.getById(row.issueId) : null;
    if (!role || !issue) {
      res.status(404).json({ error: "Chat not found" });
      return null;
    }
    return { row, role, issue: issue as unknown as Issue };
  }

  function detail(req: Request, row: ChatRow, role: "owner" | "agent" | "reader", issue: Issue): ChatDetail<Issue> {
    const viewer = req.actor.type === "board" ? req.actor.userId ?? null : null;
    return { chat: toChat(row, issue, viewer, role), issue };
  }

  router.get("/chats/:chatId", async (req, res) => {
    const loaded = await loadChat(req, res);
    if (!loaded) return;
    res.json(detail(req, loaded.row, loaded.role, loaded.issue));
  });

  // Archive or bring back a chat. Only its owner; an admin looking in cannot.
  // Archiving hides the chat from the owner's list and changes nothing else:
  // its cards stay open and a new message brings it back.
  router.patch("/chats/:chatId", validate(updateChatSchema), async (req, res) => {
    const loaded = await loadChat(req, res);
    if (!loaded) return;
    const { row, role, issue } = loaded;
    assertChatWrite(req, row);
    if (role !== "owner") throw forbidden("Only the person this chat belongs to can archive it.");
    if (row.kind !== "personal") throw unprocessable("Only your own chats with agents can be archived.");
    const archived = req.body.archived as boolean;
    const updated = await chatsSvc.setArchived(row.id, archived);
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId: row.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      action: archived ? "chat.archived" : "chat.unarchived",
      entityType: "issue",
      entityId: row.issueId,
      details: { chatId: row.id },
    });
    res.json(detail(req, updated, role, issue));
  });

  return router;
}
