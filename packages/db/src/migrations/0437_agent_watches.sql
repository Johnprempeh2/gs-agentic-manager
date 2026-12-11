CREATE TABLE "agent_watches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"user_id" text,
	"label" text NOT NULL,
	"kind" text NOT NULL,
	"target" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"on_change" text DEFAULT 'wake' NOT NULL,
	"instructions" text,
	"every_minutes" integer DEFAULT 30 NOT NULL,
	"once" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"fingerprint" text,
	"last_snapshot" jsonb,
	"last_checked_at" timestamp with time zone,
	"next_check_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_fired_at" timestamp with time zone,
	"fire_count" integer DEFAULT 0 NOT NULL,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_watches_kind_check" CHECK ("agent_watches"."kind" in ('page', 'task', 'deal')),
	CONSTRAINT "agent_watches_on_change_check" CHECK ("agent_watches"."on_change" in ('wake', 'message')),
	CONSTRAINT "agent_watches_status_check" CHECK ("agent_watches"."status" in ('active', 'done', 'cancelled', 'failing'))
);
--> statement-breakpoint
ALTER TABLE "agent_watches" ADD CONSTRAINT "agent_watches_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_watches" ADD CONSTRAINT "agent_watches_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_watches_due_idx" ON "agent_watches" USING btree ("status","next_check_at");--> statement-breakpoint
CREATE INDEX "agent_watches_company_agent_idx" ON "agent_watches" USING btree ("company_id","agent_id");