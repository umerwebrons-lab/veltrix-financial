ALTER TYPE "public"."ai_usage_status" ADD VALUE 'in_progress' BEFORE 'success';--> statement-breakpoint
CREATE TABLE "vendor_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"anchors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"number_shapes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"currency_code" text,
	"confirmed_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "page_count" integer;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "processing_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "failure_reason" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "rejected_reason" text;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "daily_neuron_limit" integer DEFAULT 5000 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD COLUMN "neurons" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_templates" ADD CONSTRAINT "vendor_templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_templates" ADD CONSTRAINT "vendor_templates_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_templates_org_vendor_uq" ON "vendor_templates" USING btree ("organization_id","vendor_id");--> statement-breakpoint
CREATE INDEX "ai_usage_provider_created_idx" ON "ai_usage_events" USING btree ("provider","created_at");