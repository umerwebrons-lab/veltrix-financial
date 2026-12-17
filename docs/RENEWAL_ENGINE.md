# Renewal Engine (M4 design)

## Recurrence
- Term defines `interval_unit` (day/week/month/year) × `interval_count`, `anchor_date`, `billing_timezone`, `notice_period_days`.
- Occurrence *n* = anchor + n × interval, always computed **from the anchor** (no drift). Month/year steps clamp to the last day of the month (Jan 31 → Feb 28/29 → Mar 31), and leap days clamp in non-leap years.
- Dates are calendar dates in the term timezone; "today" comparisons use the same timezone.
- Notice deadline = scheduled date − notice days. Period = [scheduled, next − 1 day].
- Expected amount = the price row effective on the scheduled date.

## State rules
- Trial: first occurrence = trial end date (if set), else anchor.
- Paused: no occurrences between `paused_at` and `resume_date`; existing future `scheduled` rows become `skipped`.
- Cancelled: no occurrences after `cancellation_effective_date`; later ones become `cancelled`.
- `renewal_mode = manual_approval`: occurrences within the notice window move to `awaiting_approval` and open an approval request.
- Term or price change: future `scheduled` rows that are not linked to an invoice are regenerated.

## Worker (pg-boss)
- `renewals.generate` (daily per org, and on subscription change): rolling horizon of 400 days; `INSERT … ON CONFLICT DO NOTHING` on (subscription, date).
- `renewals.remind` (daily): reminders at 30/7/1 days before notice deadline and renewal date; ledger row `(occurrence, kind, user)` makes it idempotent.
- Each run writes a `job_runs` row keyed by `(job, run_key)`; retries are capped by pg-boss `retryLimit`; final failure notifies org owners.
- Advisory lock per (job, org) prevents concurrent runs.
