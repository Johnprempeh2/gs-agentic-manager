ALTER TABLE "notification_preferences" ADD COLUMN "last_app_opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "daily_brief_on" text;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "daily_brief_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "daily_brief_dismissed_on" text;