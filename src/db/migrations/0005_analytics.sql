CREATE TABLE "budget_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"budget_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"amount" numeric(20, 6) NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_changes_amount_ck" CHECK ("budget_changes"."amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "budgets" ALTER COLUMN "period_end" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "budget_changes" ADD CONSTRAINT "budget_changes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_changes" ADD CONSTRAINT "budget_changes_budget_id_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."budgets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_changes" ADD CONSTRAINT "budget_changes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "budget_changes_uq" ON "budget_changes" USING btree ("budget_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "budgets_scope_uq" ON "budgets" USING btree ("organization_id","scope",coalesce(scope_ref_id, '00000000-0000-0000-0000-000000000000'),"period_type") WHERE archived_at IS NULL;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_start_ck" CHECK (extract(day from "budgets"."period_start") = 1);--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_scope_ck" CHECK (("budgets"."scope" = 'organization') = ("budgets"."scope_ref_id" IS NULL));