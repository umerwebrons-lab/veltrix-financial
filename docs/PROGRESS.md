# Progress

_Last updated: 2026-12-19_

## Current: M1 to M5 ✅, M6 prepared, nothing deployed → next: a test server, with the owner's approval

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
- None left: invitation e-mails were added on 2026-12-19, reports, exports and budgets in M5.

### Blockers / owner input
- SMTP server for e-mail (in-app notifications work without it), VPS access (M6). AI: free stack (Cloudflare Workers AI free tier + vendor templates + local OCR). Optional: owner adds CLOUDFLARE_ACCOUNT_ID/API_TOKEN to turn on the AI stages.

### Dev notes
- The dev database (`scripts/dev-db.ts`) needs `DATABASE_PREPARE=false` + `DATABASE_POOL_MAX=1`; otherwise it can hang inside transactions. Don't run the stock `pglite-server`: it mixes up parameterized queries as soon as the app and the worker are both connected (see `dev-db.test.ts`).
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
- OCR is English only and reads the first 3 pages. OCR was tested on clean synthetic scans only. PDF text was also checked against five real invoices from one supplier (kept out of the repo).
- Cloudflare/Ollama calls haven't been run live (no credentials here); ClamAV was only tested for the "unreachable" case.
- Documents waiting for the next day's AI allowance are retried hourly by the worker (M4), or by hand ("Read again").

## M4 Renewal engine ✅ (2026-12-19)

### Done
- Schedule, decisions, approvals, reminders and background jobs: see RENEWAL_ENGINE.md.
- Pages: `/renewals` (next 90 days, decide soon, 12 months, past, calendar), `/renewals/[id]`, `/approvals` (renewals, invoices, payments), `/notifications`;
  next billing dates on the subscription page, "Request approval" on draft invoices, approval count in the sidebar.
- E-mail through any SMTP server (nodemailer, free); without one, notifications are in-app only.
- Reader rules (`2026.12-2`): label and value blocks set apart, dates wrapped over two lines, unreadable glyphs, and "total including tax" vs zero balance lines.
- Migration 0003 (also opens verification requests for payments that were already pending).

### Verified
- `npm test`: 209 tests (new: `recurrence.test.ts` 16, `renewals.test.ts` 25, `dev-db.test.ts` 2).
- `npm run test:e2e`: 23 tests in 4 flows against the production build, with the worker running. `renewals-flow.spec.ts` (8) needs `E2E_RENEWALS_INVITE_TOKEN`.
- Bugs found and fixed: a new price couldn't be agreed for a subscription's first billing date; decisions put off by more than a month were never brought up again;
  settled approvals stayed in the unread list; the stock dev database mixed up queries from the app and the worker.

### Known limits
- Real e-mail delivery hasn't been tried (no SMTP server here); tests use a fake mailer.
- The worker ran on the dev database only, through an adapter. Its direct connection to a real Postgres server was tested in M6.
- Billing terms that start on the first billing date can't be replaced from that same day (prices can).

## Invoices arrive paid ✅ (2026-12-19)

Owner decision: invoices are added after they've been paid, so they must never show as due. Full rule: FINANCIAL_RULES 17.

- Confirming an invoice (upload or manual) approves it and records its payment in one step; the payment date and card are read from the document.
- "Approve as paid" and "Mark as paid" for drafts and invoices that were already open; voiding undoes the payment, the renewal link and the document link.
- Invoices opens on "All" and the dashboard shows "Recently paid" instead of an empty overdue list. Setting: Settings → Organization.
- Migration 0004 (no existing invoice is changed by it).
- `npm test`: 227 tests (new: `paid-rule.test.ts` 15, reader 3). `npm run test:e2e`: 25 tests; `finance-flow` runs with the rule off. Run onboarding with `E2E_EMAIL` set to the invited address.
- Known limit: a payment recorded by hand before the invoice was added isn't matched to it. Untick "Already paid" and apply that payment instead.

## M5 Analytics, domains and hosting ✅ (2026-12-19)

### Done
- **Domains and hosting** (`/domains`): the owner's sheet as a list (status, auto-renew, provider, username, renewal cost, tenure, date, comments); add, edit, delete, mark as renewed, "expiring soon" (60 days), reminders, and their cost in the dashboard and forecasts.
- **Reports** (`/reports`, `/reports/forecast`, `/reports/rates`): paid or billed by vendor, category, subscription, department, month or single entry, compared with the period before; 3, 6 or 12 months ahead; exchange rates by hand. Missing rates are asked for, never guessed.
- **Budgets** (`/budgets`): limits that repeat, history, changes from this or the next period, alerts.
- **Exports**: every report, budgets and domains as CSV or Excel (own small writer, `src/lib/export.ts`).
- Migrations 0005 and 0006 (additive). Rules: FINANCIAL_RULES 8, 11, 18, 19.

## M6 Production readiness: prepared, not deployed (2026-12-19)

### Done
- Audit log page, CSP nonces, permission test for every action, page and route, cross-organization tests.
- Compose stack rewritten for the current settings (migrations before start, shared uploads, database without internet access), `.dockerignore`, backup and restore scripts, DEPLOYMENT.md.

### Verified
- `npm test`: 353 tests. `npm run test:e2e`: 32 tests in 5 flows against the production build; `analytics-flow.spec.ts` (7) needs `E2E_ANALYTICS_INVITE_TOKEN`.
- The Excel export was opened with openpyxl. The app builds with no environment variables set, as in Docker.
- On a real PostgreSQL 17.10 server (portable, local, thrown away afterwards): migrations (twice, the second changes nothing), all 32 browser tests, the worker's own connection, two workers given the same daily runs three times over (each ran once, no duplicate messages), and `backup.sh` + `restore.sh`: every table, trigger, index and uploaded file was identical after the restore.
- Bugs found and fixed: hidden labels in tables made pages scroll sideways on phones; images would have contained `.env.local` and local data.

### Not verified
- Docker images and the compose stack (no Docker here), so also the backup scripts inside their container; real e-mail delivery, live AI calls.

### Next
- Owner input: server access, SMTP, approval to deploy to a test server. Then the DEPLOYMENT.md steps, including the restore drill.

## Dashboard, month comparison, access levels, remembered devices ✅ (2026-12-19)
- Dashboard per access level: filterable renewals (all, next 7 days, this month, next month, by type), 3D spending chart and breakdown, month comparison, needs attention, budgets, activity, access levels. Payment amounts are no longer shown to people without `payment:read`.
- `/reports/month` with export and a monthly summary notification (FINANCIAL_RULES 20). `/account`: own access and remembered devices (SECURITY). New role: supervisor.
- `npm run demo -- --slug name` fills an empty organization with made-up data.
- Browser tests: `dashboard-flow.spec.ts` (6) needs `E2E_DASHBOARD_INVITE_TOKEN`, `E2E_DASHBOARD_SLUG`, `E2E_DASHBOARD_EMAIL`.
- Known limits: the summary email needs SMTP. Domains and hosting only show as expected costs; what was paid for them counts through their invoices.

## Logo, passwords, invitation e-mails, error pages ✅ (2026-12-19)
- Logo across the app, browser tab, home screen, e-mails and README (DESIGN_SYSTEM, "Logo").
- Change your password on `/account`; "Forgot your password?" on the sign-in page (needs SMTP), or `npm run reset-link -- --email person@example.com` on the server (SECURITY). Migration 0008.
- Invitations are e-mailed when SMTP is set up; the link can still be copied.
- Branded "Page not found" and error pages. Unused starter images removed.
- `npm test`: 403 tests. `npm run test:e2e`: 48 tests in 7 flows; `account-flow.spec.ts` (10) needs `E2E_ACCOUNT_INVITE_TOKEN` and `E2E_ACCOUNT_EMAIL`, its e-mail part also `E2E_SMTP_PORT`.
- E-mail was sent over a real SMTP connection to a test server on this computer; a real provider hasn't been tried.
- Known limit (fixed 2026-12-22): someone who lost both their phone and their recovery codes couldn't reset two-step verification.

## Deployment from GitHub to cPanel: prepared, switched off (2026-12-19)
- Workflow "Check and deploy", release packing, activation with automatic rollback, and a rehearsal on Linux with PostgreSQL 17 in every run (`CPANEL.md`). Never run on the real hosting account.
- Bugs found by the rehearsal and fixed: background jobs and OCR were missing packages in production builds; the OCR gap also affected the Docker image.
- Waiting for the owner's choice of database and access: see `HANDOFF.md`.

## Search, two-step recovery, new sign-in screens ✅ (2026-12-22)
- Search anything with Ctrl+K (⌘K on a Mac) or the search box in the top bar: pages, vendors, subscriptions, invoices, domains and hosting. Results come only from your own organization and only include what your access level can open.
- Lost phone: an administrator can now reset a teammate's two-step verification on `/team`. That signs them out everywhere, and they set it up again at their next sign-in. Only a super admin can reset another super admin, and nobody can reset their own. You can get new recovery codes on `/account` with a code from your app. The sign-in code screen has a "Use a recovery code" option. This closes the known limit above.
- New sign-in, invitation and password screens:
  - a show/hide button and a Caps Lock warning on password fields;
  - a strength meter with the password rules ticked off as you type;
  - six boxes for the code;
  - a 3D picture that turns as you move the mouse.
- Dashboard:
  - a personal greeting and buttons for common tasks;
  - each summary card opens its list;
  - "Needs attention" shows a count.
- Every page change shows a loading outline straight away. With the production build, pages respond in about 0.25 s once the app is warm.
- `npm test`: 407 tests. Browser tests: 47 passed, 1 skipped.
