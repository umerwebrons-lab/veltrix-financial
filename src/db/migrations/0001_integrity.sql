-- Integrity rules that Drizzle's schema DSL cannot express.

-- Audit events are append-only.
CREATE OR REPLACE FUNCTION veltrix_audit_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_events_no_update BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION veltrix_audit_immutable();
--> statement-breakpoint

-- invoices.document_id <-> documents.linked_invoice_id is circular; add the FK after both exist.
ALTER TABLE invoices ADD CONSTRAINT invoices_document_id_fk
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL;
--> statement-breakpoint

-- Allocations may only link a payment and an invoice of the same organization and currency.
CREATE OR REPLACE FUNCTION veltrix_allocation_guard() RETURNS trigger AS $$
DECLARE p_org uuid; i_org uuid; p_cur char(3); i_cur char(3);
BEGIN
  SELECT organization_id, currency_code INTO p_org, p_cur FROM payments WHERE id = NEW.payment_id;
  SELECT organization_id, currency_code INTO i_org, i_cur FROM invoices WHERE id = NEW.invoice_id;
  IF p_org <> NEW.organization_id OR i_org <> NEW.organization_id THEN
    RAISE EXCEPTION 'allocation organization mismatch';
  END IF;
  IF p_cur <> i_cur THEN
    RAISE EXCEPTION 'allocation currency mismatch (% vs %)', p_cur, i_cur;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER payment_allocations_guard BEFORE INSERT ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION veltrix_allocation_guard();
--> statement-breakpoint

INSERT INTO currencies (code, name, minor_units) VALUES
  ('USD','US Dollar',2),('EUR','Euro',2),('GBP','Pound Sterling',2),('CAD','Canadian Dollar',2),
  ('AUD','Australian Dollar',2),('PKR','Pakistani Rupee',2),('AED','UAE Dirham',2),('INR','Indian Rupee',2),
  ('JPY','Japanese Yen',0),('CHF','Swiss Franc',2),('SGD','Singapore Dollar',2),('SAR','Saudi Riyal',2),
  ('KWD','Kuwaiti Dinar',3),('BHD','Bahraini Dinar',3)
ON CONFLICT (code) DO NOTHING;
