CREATE TYPE "public"."web_asset_kind" AS ENUM('domain', 'hosting');--> statement-breakpoint
CREATE TYPE "public"."web_asset_status" AS ENUM('active', 'not_renewing', 'cancelled');--> statement-breakpoint
CREATE TABLE "web_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" "web_asset_kind" NOT NULL,
	"name" text NOT NULL,
	"status" "web_asset_status" DEFAULT 'active' NOT NULL,
	"auto_renew" boolean NOT NULL,
	"provider" text NOT NULL,
	"account_username" text,
	"renewal_cost" numeric(20, 6) NOT NULL,
	"currency_code" char(3) NOT NULL,
	"term_months" integer NOT NULL,
	"expires_on" date NOT NULL,
	"notes" text,
	"last_reminder" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "web_assets_cost_ck" CHECK ("web_assets"."renewal_cost" >= 0),
	CONSTRAINT "web_assets_term_ck" CHECK ("web_assets"."term_months" BETWEEN 1 AND 120)
);
--> statement-breakpoint
ALTER TABLE "web_assets" ADD CONSTRAINT "web_assets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_assets" ADD CONSTRAINT "web_assets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "web_assets_domain_uq" ON "web_assets" USING btree ("organization_id","name") WHERE kind = 'domain';--> statement-breakpoint
CREATE INDEX "web_assets_org_expiry_idx" ON "web_assets" USING btree ("organization_id","expires_on");