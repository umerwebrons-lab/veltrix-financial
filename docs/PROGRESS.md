# Progress

_Last updated: 2026-12-18_

## Current: M1 Foundation ✅ (pending commit) → next: M2 Financial database

### Done
- Base imported from SubscriptionOS; out-of-scope modules removed (webhooks, CSV import, Azure-only extraction).
- Schema rewritten (37 tables), baseline + integrity migrations, PGlite dev server and test harness.
- Auth: invitations, scrypt passwords, lockout, rate limits, TOTP MFA + recovery codes, DB sessions, RBAC guard, audit.
- Design system (tokens, UI kit), app shell, auth screens, dashboard on real queries (position band, cash horizon, renewals, overdue).
- Money library with currency minor units and exact formatting.

### Verified
- `npm test`: 65 tests passing (unit + PGlite integration: schema integrity, auth flows).
- `npm run test:e2e`: invite → MFA enrollment → dashboard → sign out → password + TOTP sign-in (3/3).
- `npm run typecheck`, `npm run build` clean.
- Bugs found and fixed by E2E: recovery codes hidden by re-render redirect; login form cleared the email after an error.

### Next (M2)
Vendors + aliases, categories/departments/cost centers, subscriptions (terms/prices), invoices + lines (manual), payments + allocations + verification + refunds + credit notes, team management (invite UI), org settings. Integration tests for every invariant in FINANCIAL_RULES.md.

### Blockers / owner input
- SMTP (M4 email), VPS access (M6). AI: free stack (Cloudflare Workers AI free tier + vendor templates + local OCR). Owner to add CLOUDFLARE_ACCOUNT_ID/API_TOKEN before M3.

### Dev notes
- pglite-server needs `DATABASE_PREPARE=false` + `DATABASE_POOL_MAX=1` (disables prepared statements and type fetching); otherwise it can hang inside transactions.
- `next start` warns about `output: standalone`; production uses `node .next/standalone/server.js`.
