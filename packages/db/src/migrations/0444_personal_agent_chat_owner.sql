ALTER TABLE "companies" ADD COLUMN "agent_chat_oversight" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- GRE-8949: name the owner in each personal chat's title ("Ben's chat with
-- Everest"). Only untouched default titles change; nothing is deleted.
UPDATE "issues" AS i
SET "title" = split_part(btrim(u."name"), ' ', 1) || '''s chat with ' || a."name"
FROM "user" AS u, "agents" AS a
WHERE i."conversation_agent_id" IS NOT NULL
  AND i."conversation_user_id" IS NOT NULL
  AND i."conversation_agent_id" = a."id"
  AND i."conversation_user_id" = u."id"
  AND i."title" = 'Chat with ' || a."name"
  AND u."id" <> 'local-board'
  AND btrim(coalesce(u."name", '')) <> '';
