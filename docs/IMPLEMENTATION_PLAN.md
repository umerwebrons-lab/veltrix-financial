# Veltrix — Implementation Plan

Functional spec: the Veltrix "Complete Development, AI Model Routing & Token Optimization Directive".
Design spec: `docs/DESIGN_SYSTEM.md`. Progress: `docs/PROGRESS.md`.

## Starting point (inherited base)

Veltrix was bootstrapped from the owner's SubscriptionOS codebase (with permission). It was inherited as a **scaffold, not a working app**:

| Area | Inherited state | Gap |
|---|---|---|
| Auth | `getSession()` always returns `null` | No login, sessions, MFA or invitations, so no action can run |
| DB | 30 Drizzle tables, no base migration | Need categories, AI usage/budgets, job runs, timestamptz, duplicate constraints, org-scoped aliases |
| Money | decimal.js helpers | Good; needs currency-scale rounding, allocation rules, tests against DB |
| Renewals | monthly-multiple only, naive | Daily/weekly/custom, timezones, anchors, pause/trial/notice, idempotent worker |
| Invoices | Azure Document Intelligence only | Need staged pipeline: pdf text, then OCR, then cheap LLM, then strong LLM, then human |
| UI | Inline styles, old orange brand | Token-based Veltrix light theme |
| Tests | Pure unit tests | Need DB integration tests (PGlite), authz tests, Playwright |
| Infra | Compose, Caddy, backup script | Validate; restore test; hardening doc |

## Dependency map

```
M1 Foundation ─┬─> M2 Financial DB ─┬─> M3 Invoice Intelligence ─┐
 (shell, auth, │                    ├─> M4 Renewal Engine ───────┼─> M5 Analytics ─> M6 Production
  PGlite, RBAC)│                    └─> Payments/approvals ──────┘
               └─> security controls applied in every milestone
```

Auth and org scoping are pulled into M1 because every financial action depends on `requireSession()`.

## Milestones

### M1 — Foundation and design
- Veltrix rebrand, design tokens, fonts
- App shell (sidebar, top bar), reusable UI kit
- DB driver switch: PGlite (dev/test) and postgres.js (prod)
- Auth: email+password, DB sessions, TOTP MFA, invitation-only accounts
- Server-side permission guard used by every action; org scoping helper
- Dashboard wired to real queries (empty states when there's no data)

### M2 — Financial database
- Schema revision and baseline migration; seed with synthetic data
- Vendors (+aliases), categories, departments, cost centers, owners
- Subscriptions with term/price history; invoices and line items; payments, allocations, refunds, credit notes
- Invariants: allocations ≤ payment, ≤ invoice balance; no duplicate invoice per vendor+number; idempotent posting
- Integration tests against PGlite

### M3 — Invoice intelligence
- Private upload storage (local disk adapter + S3 adapter), MIME/magic-byte checks, size limits, ClamAV hook
- SHA-256 dedupe and an extraction cache keyed by (org, hash, pipeline version)
- Stages 1–5 per `docs/AI_STRATEGY.md`; AI provider abstraction, usage ledger, budgets, AI Usage dashboard
- Vendor/subscription matching and duplicate detection

### M4 — Renewal engine
- Recurrence library (all cycles, month-end clamping, leap years, timezones, anchors)
- Durable pg-boss worker: idempotent generation, job-run log, retries, failure alerts
- Calendar, reminders (in-app + email), cancellation deadlines, decisions, approval workflows

### M5 — Analytics
- Monthly/annual/vendor/category spend from actual payments (base currency via FX table)
- Forecast from renewal occurrences (kept separate from actuals), budget variance
- CSV/XLSX export with permission checks and audit

### M6 — Security and production
_Prepared; what still needs a server is listed in PROGRESS.md and DEPLOYMENT.md._
- Security audit, authn/authz test suites, rate limiting, CSP nonces
- Docker images, compose validation, Caddy TLS, Linux hardening runbook
- Backup and **restore test**, monitoring and health checks
- Deployment prep (no deploy without explicit approval)

## Known blockers (need owner input or credentials)
- AI: free stack: Cloudflare Workers AI free tier (needs a free account + API token), vendor templates, local OCR, human review
- SMTP credentials for email reminders: until then, the dev mailer writes to the log
- S3 credentials: local private disk storage is used until then
- VPS access: deployment is prepared, not executed
