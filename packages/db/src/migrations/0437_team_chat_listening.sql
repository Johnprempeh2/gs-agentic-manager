ALTER TABLE "issue_participants" ADD COLUMN "listening_at" timestamp with time zone;--> statement-breakpoint
-- Group chats: the company's lead agent listens in the groups it is already in,
-- so it joins in when it can help without an @mention (members can turn it off).
UPDATE "issue_participants" p SET "listening_at" = now()
FROM "issues" i, "agents" a
WHERE p."issue_id" = i."id" AND i."origin_kind" = 'team_chat' AND i."origin_id" IS NULL
  AND p."principal_type" = 'agent' AND a."id"::text = p."principal_id" AND a."role" = 'ceo';
