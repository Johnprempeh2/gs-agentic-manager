CREATE TABLE "issue_builds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"state" text DEFAULT 'build' NOT NULL,
	"source" text DEFAULT 'person' NOT NULL,
	"created_by_user_id" text,
	"created_by_agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "issue_builds" ADD CONSTRAINT "issue_builds_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_builds" ADD CONSTRAINT "issue_builds_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_builds" ADD CONSTRAINT "issue_builds_created_by_agent_id_agents_id_fk" FOREIGN KEY ("created_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issue_builds_company_issue_uq" ON "issue_builds" USING btree ("company_id","issue_id");--> statement-breakpoint
CREATE INDEX "issue_builds_issue_idx" ON "issue_builds" USING btree ("issue_id");--> statement-breakpoint
-- Backfill (John, 30 Nov): mark the prototypes, demos and client portals
-- already built as builds, so they show on their project at once. A task
-- counts when it is not hidden or cancelled, has some work saved on it, and
-- its title names a prototype or demo (not a video, film, layout fix, check
-- or scope note), or names a portal and has a preview link.
INSERT INTO "issue_builds" ("company_id", "issue_id", "state", "source")
SELECT i."company_id", i."id", 'build', 'backfill'
FROM "issues" i
WHERE i."hidden_at" IS NULL
  AND i."status" <> 'cancelled'
  AND i."title" !~* '\m(video|videos|film|films|layout|verify|scope)\M'
  AND (
    (i."title" ~* '\m(prototype|prototypes|demo|demos)\M'
      AND EXISTS (SELECT 1 FROM "issue_work_products" wp WHERE wp."issue_id" = i."id"))
    OR (i."title" ~* '\mportal\M'
      AND EXISTS (SELECT 1 FROM "issue_work_products" wp WHERE wp."issue_id" = i."id" AND wp."type" = 'preview_url'))
  )
ON CONFLICT ("company_id", "issue_id") DO NOTHING;
