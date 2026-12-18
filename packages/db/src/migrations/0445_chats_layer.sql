-- GRE-8959: a chat becomes its own record, step 1 (chat redesign, GRE-296).
-- Additive: one new table, one row per existing chat with an agent, and two
-- triggers. No existing row changes; messages, cards, files and runs stay on
-- the chat's issue. Team chats get their rows in step 2.
-- Rollback:
--   DROP TRIGGER IF EXISTS "issue_comments_touch_chat" ON "issue_comments";
--   DROP FUNCTION IF EXISTS "issue_comments_touch_chat"();
--   DROP TRIGGER IF EXISTS "issues_sync_chat" ON "issues";
--   DROP FUNCTION IF EXISTS "issues_sync_chat"();
--   DROP TABLE IF EXISTS "chats";
CREATE TABLE "chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"owner_user_id" text,
	"agent_id" uuid,
	"issue_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_message_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	CONSTRAINT "chats_kind_check" CHECK ("chats"."kind" in ('personal', 'team', 'board_question'))
);
--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chats_issue_uq" ON "chats" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "chats_company_owner_idx" ON "chats" USING btree ("company_id","owner_user_id");
--> statement-breakpoint
-- One chat per chat issue: a person's chat with an agent, or a board question.
-- A hidden (closed) chat starts archived.
INSERT INTO "chats" ("company_id", "kind", "owner_user_id", "agent_id", "issue_id", "created_at", "last_message_at", "archived_at")
SELECT i."company_id",
  CASE WHEN i."origin_kind" = 'strategy_board_question' THEN 'board_question' ELSE 'personal' END,
  i."conversation_user_id", i."conversation_agent_id", i."id", i."created_at",
  (SELECT max(c."created_at") FROM "issue_comments" c WHERE c."issue_id" = i."id"),
  i."hidden_at"
FROM "issues" i
WHERE i."conversation_agent_id" IS NOT NULL
ON CONFLICT ("issue_id") DO NOTHING;
--> statement-breakpoint
-- Every new chat issue gets its chat row, whichever path creates it. A chat
-- issue that stops being a chat loses its row.
CREATE OR REPLACE FUNCTION "issues_sync_chat"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."conversation_agent_id" IS NULL THEN
    IF TG_OP = 'UPDATE' THEN
      DELETE FROM "chats" WHERE "issue_id" = NEW."id";
    END IF;
    RETURN NULL;
  END IF;
  INSERT INTO "chats" ("company_id", "kind", "owner_user_id", "agent_id", "issue_id", "created_at")
  VALUES (
    NEW."company_id",
    CASE WHEN NEW."origin_kind" = 'strategy_board_question' THEN 'board_question' ELSE 'personal' END,
    NEW."conversation_user_id", NEW."conversation_agent_id", NEW."id", NEW."created_at"
  )
  ON CONFLICT ("issue_id") DO UPDATE SET
    "kind" = EXCLUDED."kind",
    "owner_user_id" = EXCLUDED."owner_user_id",
    "agent_id" = EXCLUDED."agent_id";
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "issues_sync_chat" ON "issues";
--> statement-breakpoint
CREATE TRIGGER "issues_sync_chat"
AFTER INSERT OR UPDATE OF "conversation_agent_id", "conversation_user_id", "origin_kind" ON "issues"
FOR EACH ROW EXECUTE FUNCTION "issues_sync_chat"();
--> statement-breakpoint
-- A new message moves the chat up the list and brings an archived chat back,
-- so a reply is never hidden.
CREATE OR REPLACE FUNCTION "issue_comments_touch_chat"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "chats"
  SET "last_message_at" = greatest(coalesce("last_message_at", NEW."created_at"), NEW."created_at"),
    "archived_at" = NULL
  WHERE "issue_id" = NEW."issue_id";
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "issue_comments_touch_chat" ON "issue_comments";
--> statement-breakpoint
CREATE TRIGGER "issue_comments_touch_chat"
AFTER INSERT ON "issue_comments"
FOR EACH ROW EXECUTE FUNCTION "issue_comments_touch_chat"();
