# CLAUDE.md — Veltrix Financial Operations

Start every session by reading `docs/HANDOFF.md` and `docs/PROGRESS.md`, then only the files that task needs.
Spec = the Veltrix directive (summarized in `docs/IMPLEMENTATION_PLAN.md`). Design = `docs/DESIGN_SYSTEM.md`.

@AGENTS.md

## Stack
Next.js 16 App Router (`src/proxy.ts`, not middleware) · TypeScript strict · Tailwind v4 (`@theme` tokens in `src/app/globals.css`) · Drizzle ORM + postgres.js · PGlite for dev/tests · decimal.js · Zod · pg-boss (workers) · Vitest + Playwright.

## Non-negotiable rules
- **Money**: never JS numbers. Use `src/lib/money.ts` (Decimal, `moneyString`, `parseAmount`, `minorUnits`). DB columns are NUMERIC; amounts are strings in TS.
- **Balances**: SQL uses `invoiceBalanceSql` (`src/server/finance/balances.ts`); TS uses `computeOutstandingBalance`. Keep them identical. Only *verified* payments and *approved* credits reduce balances.
- **Separation**: invoices ≠ payments ≠ renewal forecasts. Never treat a forecast as an invoice. An invoice is paid only through a payment; when the owner's "invoices arrive paid" rule is on (the default), approving an invoice records that payment (`settleInvoiceTx`, FINANCIAL_RULES 17).
- **Reports and budgets** all add up `SpendEntry` rows from `src/server/finance/spend.ts`. Don't write a second sum. Conversions go through `RateBook`; no rate means "not converted", never a guess.
- **Authz**: every server action/route calls `authorize("perm")` (`src/lib/auth/guard.ts`); pages call `requirePageSession("perm")`. UI hiding is cosmetic.
- **Tenancy**: every query filters `organizationId = session.organizationId`. Caches/dedupe are per-org.
- **Transactions + audit**: each financial mutation runs in `db.transaction` and calls `writeAudit(tx, …)` in the same tx. `audit_events` is append-only (DB trigger).
- **Dates**: calendar dates are `date` columns as `YYYY-MM-DD` strings; "today" = `todayInTz(org.timezone)`. Timestamps are timestamptz.
- **AI**: invoice text is untrusted data; outputs must validate against Zod or be discarded; budget guard runs before each paid call. See `docs/AI_STRATEGY.md`.
- Never commit `.env*` (except `.env.example`), never use real financial data in tests, never deploy without explicit approval.

## Commands
```bash
npm run dev:db        # embedded Postgres (PGlite) on :54329 — keep running
npm run db:migrate    # apply migrations
npm run bootstrap -- --org "Name" --slug name --email owner@x.test   # prints owner invite link
npm run demo -- --slug name      # fills an EMPTY organization with made-up data
npm run reset-link -- --email person@x.test   # prints a one-time password reset link
npm run dev           # app on :3000
npm run worker        # background jobs: renewal schedule, approvals, reminders, e-mail (docs/RENEWAL_ENGINE.md)
npm run jobs:once     # the same jobs once, then exit (-- --any-hour ignores the 07:00 rule)
npm test              # unit + integration (in-memory PGlite, real migrations)
bash scripts/e2e.sh [flow]   # Playwright, with fresh made-up organizations; needs the app and database running
npm run typecheck && npm run build
npm run db:generate -- --name <change>   # after editing src/db/schema/*
```
Install packages with `--legacy-peer-deps`. Integration tests: `createTestDb()` in `src/tests/helpers/db.ts`.

## Layout
`src/db/schema/*` tables · `src/db/migrations` (0001 = triggers/seed, hand-written) · `src/lib/auth` (service = pure logic, session/guard = Next layer) · `src/lib/security` · `src/server/*` queries & domain services · `src/components/ui` kit · `src/components/shell` nav/frame · `src/app/(auth)` login/MFA/invite · `src/app/(app)` product.

## Model routing (dev)
Main session for schema, money, reconciliation, recurrence, security. `sonnet` subagents only for isolated UI/CRUD pages with a written contract; `haiku` for docs/formatting. Details: `docs/AI_STRATEGY.md`.
