# Progress

_Last updated: 2026-12-18_

## Current: M3 Invoice intelligence ✅ → next: M4 Renewal engine

### M1 Foundation ✅ (commit a0e62a6)
Schema (37 tables), PGlite dev/test harness, auth (invitations, scrypt, lockout, rate limits, TOTP MFA, recovery codes, DB sessions), RBAC, audit, design system, app shell, dashboard.

### M2 Done
- Domain services (`src/server/domain/`), each enforcing permissions, org scoping and audit in one transaction:
  vendors + aliases + name normalization; reference lists (categories, departments, cost centers, brands);
  subscriptions with versioned terms and price history and lifecycle transitions; invoices (draft → approve, lines, duplicate
  detection, void, dispute); payments (pending → verify with segregation of duties, fail, reverse), allocations and reversal,
  refunds, credit notes; team (invite, role change, suspend, last-owner protection); organization settings.
- Shared ledger (`ledger.ts`) recomputes invoice status from balances after every money movement.
- UI: Vendors, Subscriptions, Invoices (line editor with live totals), Payments (allocation picker), Team (invite link), Settings (org + reference lists).
  Forms keep typed values after validation errors; destructive actions confirm and ask for a reason.

### Verified
- `npm test`: 105 tests (unit + PGlite integration). New: `finance.test.ts` (21: totals, duplicates, pending vs verified,
  segregation of duties, over-allocation, cross-vendor/currency, reversal, failure, refunds, credit notes, disputes, org isolation, audit),
  `catalog.test.ts` (15: vendors, subscriptions, price history, lifecycle, team, settings), `queries.test.ts` (4: every page query).
- `npm run test:e2e`: onboarding (3) + `finance-flow.spec.ts` (4): vendor → subscription → invoice (draft, duplicate blocked, approve)
  → pending payment leaves balance unchanged → verification reduces it → dashboard reflects it.
- `typecheck`, `lint`, `build` clean.
- Bugs found by tests and fixed: invoice-number normalization missed separators; unknown currency codes accepted; price "unchanged" check compared strings;
  balance SQL had an ambiguous column on single-table queries (found by E2E, now covered by `queries.test.ts`).

### Known limits (by design, later milestones)
- Invitation emails: link is shown to copy (SMTP in M4). Renewal schedule/forecast: M4. Reports/exports/budgets: M5.

### Blockers / owner input
- SMTP (M4 email), VPS access (M6). AI: free stack (Cloudflare Workers AI free tier + vendor templates + local OCR). Optional: owner adds CLOUDFLARE_ACCOUNT_ID/API_TOKEN to turn on the AI stages.

### Dev notes
- pglite-server needs `DATABASE_PREPARE=false` + `DATABASE_POOL_MAX=1` (disables prepared statements and type fetching); otherwise it can hang inside transactions.
- `next start` warns about `output: standalone`; production uses `node .next/standalone/server.js`.

## M3 Invoice intelligence ✅ (2026-12-18)

Owner rule: free models and free/open-source software only. No paid software or integrations.

### Done
- Documents inbox (`/documents`): multi-file upload, filters, search; review page with page preview beside a pre-filled form, reasons for anything uncertain,
  duplicate warning (attach to the existing invoice), reject/reopen, read again. Confirming creates a **draft** invoice linked to the file.
- Pipeline (`src/server/extraction/`): PDF text → local OCR → optional free AI (Cloudflare free allocation or self-hosted Ollama) → human review. See AI_STRATEGY.md.
- Private storage, content-based file checks, per-org dedupe, optional ClamAV; files served only through authorized routes. See SECURITY.md.
- AI usage page (`/ai-usage`): how documents were read, correction rate, call log, owner settings.
- Migration 0002.

### Verified
- `npm test`: 160 tests (new: `extraction-rules.test.ts` 30, `documents.test.ts` 25, with real generated PDFs, including a scan read by OCR, and a fake AI provider).
- `npm run test:e2e`: `documents-flow.spec.ts` (8, needs `E2E_DOCS_INVITE_TOKEN`) and `finance-flow.spec.ts` (4) pass against the production build.
- `typecheck`, `lint`, `build` clean.
- Bugs found and fixed: "Invoice date / Due date" headers misread; a lone due date used as the invoice date; minus sign lost in "-$10.00";
  uploads over 10 MB would have been truncated by the proxy default; the build traced the whole project into the standalone output.

### Known limits
- Invoices are read at header level (number, dates, currency, subtotal, tax, total). Line items aren't extracted: the form starts with one line the reviewer can split.
- OCR is English only and reads the first 3 pages. Tested on clean synthetic documents, not yet on real supplier invoices.
- Cloudflare/Ollama calls haven't been run live (no credentials here); ClamAV was only tested for the "unreachable" case.
- Documents waiting for the next day's AI allowance are retried by hand ("Read again") until the M4 worker calls `retryAwaitingBudget()`.

## Next: M4 Renewal engine
