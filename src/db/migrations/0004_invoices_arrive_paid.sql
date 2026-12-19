ALTER TYPE "public"."payment_method" ADD VALUE 'card';--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "invoices_arrive_paid" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "paid_on" date;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "paid_method" "payment_method";--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "paid_account" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "settles_invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_settles_invoice_id_invoices_id_fk" FOREIGN KEY ("settles_invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_settles_invoice_uq" ON "payments" USING btree ("settles_invoice_id") WHERE status = 'verified';--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_paid_ck" CHECK (("invoices"."paid_on" IS NULL) = ("invoices"."paid_method" IS NULL));