CREATE TABLE "agent_scheduled_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"chat_id" uuid,
	"body" text NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"subject_key" text,
	"voice" boolean DEFAULT false NOT NULL,
	"send_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"comment_id" uuid,
	"created_by_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_scheduled_messages" ADD CONSTRAINT "agent_scheduled_messages_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_scheduled_messages" ADD CONSTRAINT "agent_scheduled_messages_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_scheduled_messages_due_idx" ON "agent_scheduled_messages" USING btree ("status","send_at");--> statement-breakpoint
CREATE INDEX "agent_scheduled_messages_agent_idx" ON "agent_scheduled_messages" USING btree ("company_id","agent_id","status");