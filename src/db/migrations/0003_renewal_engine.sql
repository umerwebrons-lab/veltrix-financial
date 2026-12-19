ALTER TABLE "approval_requests" ALTER COLUMN "requested_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "email_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "notifications_email_queue_idx" ON "notifications" USING btree ("created_at") WHERE email_status = 'queued';--> statement-breakpoint
-- Payments recorded before approvals existed still need someone to verify them.
INSERT INTO approval_requests (organization_id, type, resource_type, resource_id, title, amount, currency_code, requested_by, created_at)
SELECT p.organization_id, 'payment_verification', 'payment', p.id, 'Payment to ' || v.name, p.amount, p.currency_code, p.created_by, p.created_at
FROM payments p JOIN vendors v ON v.id = p.vendor_id
WHERE p.status = 'pending'
ON CONFLICT DO NOTHING;
