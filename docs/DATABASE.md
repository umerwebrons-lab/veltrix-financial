# Database

Source of truth: `src/db/schema/*.ts` → `npm run db:generate` → `src/db/migrations`. `0001_integrity.sql` is hand-written (triggers, seed).

## Conventions
- UUID PKs; `organization_id` on every tenant table; timestamps `timestamptz`; calendar dates `date`.
- Money `NUMERIC(20,6)` + `char(3)` ISO currency; rounded to currency minor units on write.
- History by **closing and reopening rows**, never by overwriting: terms and prices have `effective_from/effective_to` with one open row (partial unique index).
- Soft states (`archived_at`, `void`, `reversed_at`) instead of deletes for financial records.

## Tables (by domain)
| Domain | Tables |
|---|---|
| Identity | organizations, users, memberships, sessions, mfa_recovery_codes, invitations, rate_limits |
| Reference | departments, categories, brands, cost_centers, vendors, vendor_aliases, currencies, fx_rates |
| Subscriptions | subscriptions, subscription_terms, subscription_prices |
| Payables | invoices, invoice_lines, credit_notes |
| Cash | payments, payment_allocations, refunds |
| Renewals | renewal_occurrences, renewal_decisions, renewal_reminders |
| Documents/AI | documents, document_extractions, extraction_fields, ai_usage_events, ai_settings, vendor_templates |
| Workflow | approval_requests, budgets, notifications, job_runs, audit_events |

## Integrity guarantees (enforced in DB)
- Duplicate invoice: unique `(org, vendor, normalized_number)` where `status <> 'void'`.
- Positive amounts: CHECKs on payments, allocations, refunds, credit notes; non-negative totals and prices.
- Allocations: same org and same currency as both payment and invoice (trigger); one active allocation per payment–invoice pair.
- Payments idempotency: unique `(org, idempotency_key)`.
- Renewals idempotency: unique `(subscription_id, scheduled_date)`; reminders unique per (occurrence, kind, user).
- Document dedupe: unique `(org, sha256)` (never across orgs).
- Audit: `audit_events` UPDATE/DELETE raise an exception.
