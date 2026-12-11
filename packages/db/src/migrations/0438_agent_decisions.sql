CREATE TABLE "agent_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"reasoning" text NOT NULL,
	"expected" text,
	"confidence" integer,
	"category" text,
	"approval_id" uuid,
	"issue_id" uuid,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"review_stage" integer DEFAULT 0 NOT NULL,
	"next_review_at" timestamp with time zone,
	"last_asked_at" timestamp with time zone,
	"outcome" text,
	"outcome_note" text,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_decisions_outcome_check" CHECK ("agent_decisions"."outcome" is null or "agent_decisions"."outcome" in ('good', 'mixed', 'bad')),
	CONSTRAINT "agent_decisions_confidence_check" CHECK ("agent_decisions"."confidence" is null or ("agent_decisions"."confidence" between 0 and 100))
);
--> statement-breakpoint
ALTER TABLE "agent_decisions" ADD CONSTRAINT "agent_decisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_decisions" ADD CONSTRAINT "agent_decisions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_decisions_review_due_idx" ON "agent_decisions" USING btree ("next_review_at");--> statement-breakpoint
CREATE INDEX "agent_decisions_company_agent_idx" ON "agent_decisions" USING btree ("company_id","agent_id","decided_at");