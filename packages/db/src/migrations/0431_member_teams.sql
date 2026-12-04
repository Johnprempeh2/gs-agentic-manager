CREATE TABLE "connection_grant_teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_teams_company_id_uq" UNIQUE("company_id","id")
);
--> statement-breakpoint
ALTER TABLE "connection_grant_members" ADD COLUMN "source" text DEFAULT 'direct' NOT NULL;--> statement-breakpoint
ALTER TABLE "connection_grant_teams" ADD CONSTRAINT "connection_grant_teams_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_grant_teams" ADD CONSTRAINT "connection_grant_teams_company_grant_fk" FOREIGN KEY ("company_id","grant_id") REFERENCES "public"."connection_grants"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_grant_teams" ADD CONSTRAINT "connection_grant_teams_company_team_fk" FOREIGN KEY ("company_id","team_id") REFERENCES "public"."member_teams"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_team_members" ADD CONSTRAINT "member_team_members_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_team_members" ADD CONSTRAINT "member_team_members_company_team_fk" FOREIGN KEY ("company_id","team_id") REFERENCES "public"."member_teams"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_teams" ADD CONSTRAINT "member_teams_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "connection_grant_teams_grant_team_uq" ON "connection_grant_teams" USING btree ("grant_id","team_id");--> statement-breakpoint
CREATE INDEX "connection_grant_teams_company_team_idx" ON "connection_grant_teams" USING btree ("company_id","team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "member_team_members_team_user_uq" ON "member_team_members" USING btree ("team_id","user_id");--> statement-breakpoint
CREATE INDEX "member_team_members_company_user_idx" ON "member_team_members" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE INDEX "member_teams_company_idx" ON "member_teams" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "member_teams_company_name_uq" ON "member_teams" USING btree ("company_id","name");--> statement-breakpoint
ALTER TABLE "connection_grant_members" ADD CONSTRAINT "connection_grant_members_source_check" CHECK ("connection_grant_members"."source" in ('direct', 'team'));