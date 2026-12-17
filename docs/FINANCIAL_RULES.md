# Financial Rules

1. **Three separate things.** An *invoice* is a claim (what we owe). A *payment* is cash that moved. A *renewal occurrence* is a forecast. None is ever converted into another implicitly.
2. **Invoice lifecycle**: `draft` (captured, unapproved, never payable) → `open` (approved) → `partially_paid`/`paid` (derived) · `disputed` · `void`. "Overdue" is derived: payable and `due_date < today` in the org timezone.
3. **Outstanding balance** = total − Σ active allocations of **verified** payments − Σ **approved** credit notes, floored at 0. Pending payments never reduce balances. (`computeOutstandingBalance` ≡ `invoiceBalanceSql`.)
4. **Payments** start `pending`; a user with `payment:verify` verifies them. The verifier must differ from the recorder unless the org has a single finance user (logged in audit). Reversal reverses all allocations (soft) and is audited.
5. **Allocations**: one payment can cover many invoices, and many payments can cover one invoice. Σ allocations ≤ payment amount; each allocation ≤ invoice balance at posting time (checked inside the transaction with row locks). Same currency only. Cross-currency settlement needs a manual FX adjustment and is out of scope for v1.
6. **Refunds** reduce net spend for the period they're confirmed in; they don't reopen invoices. To reopen one, reverse the allocation.
7. **Uploads are not proof of payment.** A document only proposes invoice fields; a human confirms.
8. **Currencies**: amounts are stored in their original currency. Reports convert to the org base currency with the `fx_rates` row effective on the transaction date, and show the rate used. If a rate is missing, the amount is reported unconverted and the gap is listed. Values are never guessed.
9. **Rounding**: postings round half-up to the currency's minor units; aggregates use banker's rounding.
10. **Corrections** never overwrite: void and re-enter, reverse and re-allocate, or close and reopen the price row. Every financial mutation is audited in the same transaction.
11. **Spend recognition** (reports): *actual* = verified payments (minus confirmed refunds) by payment date; *billed* = approved invoices by invoice date; *forecast* = open renewal occurrences by scheduled date.
12. **Duplicate invoices**: one live (non-void) invoice per vendor + normalized number. Normalization uppercases and strips whitespace and `- _ / . #`, so `INV-001`, `inv 001` and `INV/001` collide. Enforced by the `invoices_dup_uq` partial index as well as the service.
13. **Allocation headroom**: a new allocation may take at most *outstanding − active allocations of pending payments*, so two unverified payments can't jointly over-cover an invoice. Failing or reversing a payment releases its allocations.
14. **No future-dated payments**: a payment date later than tomorrow (UTC) is rejected. Money that hasn't moved is a forecast, not a payment.
15. **Locks**: disputed invoices take no payments; invoices with active allocations or approved credits can't be voided; verified payments with non-void refunds can't be reversed; base currency is locked once invoices, payments or prices exist; vendors with live subscriptions can't be archived; the last active owner can't be demoted or suspended.
