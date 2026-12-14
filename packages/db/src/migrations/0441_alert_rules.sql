CREATE TABLE "alert_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"watched_user_id" text NOT NULL,
	"action_groups" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notify_user_id" text NOT NULL,
	"throttle_minutes" integer DEFAULT 5 NOT NULL,
	"pending_events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_notified_at" timestamp with time zone,
	"notify_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_by_user_id" text,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alert_rules_company_watched_idx" ON "alert_rules" USING btree ("company_id","watched_user_id");