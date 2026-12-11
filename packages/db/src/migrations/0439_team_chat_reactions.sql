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
ALTER TABLE "team_chat_reactions" ADD CONSTRAINT "team_chat_reactions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_chat_reactions" ADD CONSTRAINT "team_chat_reactions_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_chat_reactions" ADD CONSTRAINT "team_chat_reactions_comment_id_issue_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."issue_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "team_chat_reactions_comment_reactor_emoji_uq" ON "team_chat_reactions" USING btree ("comment_id","reactor_type","reactor_id","emoji");--> statement-breakpoint
CREATE INDEX "team_chat_reactions_issue_idx" ON "team_chat_reactions" USING btree ("issue_id");