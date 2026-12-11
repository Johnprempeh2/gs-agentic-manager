CREATE TABLE "team_chat_poll_votes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"comment_id" uuid NOT NULL,
	"voter_type" text NOT NULL,
	"voter_id" text NOT NULL,
	"option_ids" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_chat_reactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"comment_id" uuid NOT NULL,
	"reactor_type" text NOT NULL,
	"reactor_id" text NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "issue_participants" ADD COLUMN "listening_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "team_chat_poll_votes" ADD CONSTRAINT "team_chat_poll_votes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_chat_poll_votes" ADD CONSTRAINT "team_chat_poll_votes_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_chat_poll_votes" ADD CONSTRAINT "team_chat_poll_votes_comment_id_issue_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."issue_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_chat_reactions" ADD CONSTRAINT "team_chat_reactions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_chat_reactions" ADD CONSTRAINT "team_chat_reactions_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_chat_reactions" ADD CONSTRAINT "team_chat_reactions_comment_id_issue_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."issue_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "team_chat_poll_votes_comment_voter_uq" ON "team_chat_poll_votes" USING btree ("comment_id","voter_type","voter_id");--> statement-breakpoint
CREATE INDEX "team_chat_poll_votes_issue_idx" ON "team_chat_poll_votes" USING btree ("issue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_chat_reactions_comment_reactor_emoji_uq" ON "team_chat_reactions" USING btree ("comment_id","reactor_type","reactor_id","emoji");--> statement-breakpoint
CREATE INDEX "team_chat_reactions_issue_idx" ON "team_chat_reactions" USING btree ("issue_id");--> statement-breakpoint
-- Group chats: the company's lead agent listens in the groups it is already in,
-- so it joins in when it can help without an @mention (members can turn it off).
UPDATE "issue_participants" p SET "listening_at" = now()
FROM "issues" i, "agents" a
WHERE p."issue_id" = i."id" AND i."origin_kind" = 'team_chat' AND i."origin_id" IS NULL
  AND p."principal_type" = 'agent' AND a."id"::text = p."principal_id" AND a."role" = 'ceo';
