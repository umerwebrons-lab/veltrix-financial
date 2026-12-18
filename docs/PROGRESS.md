# Progress

_Last updated: 2026-12-18_

## Current: M2 Financial database ✅ (pending push) → next: M3 Invoice intelligence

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
- Invitation emails: link is shown to copy (SMTP in M4). Renewal schedule/forecast: M4. Invoice upload/extraction: M3. Reports/exports/budgets: M5.

### Blockers / owner input
- SMTP (M4 email), VPS access (M6). AI: free stack (Cloudflare Workers AI free tier + vendor templates + local OCR). Owner to add CLOUDFLARE_ACCOUNT_ID/API_TOKEN before M3.

### Dev notes
- pglite-server needs `DATABASE_PREPARE=false` + `DATABASE_POOL_MAX=1` (disables prepared statements and type fetching); otherwise it can hang inside transactions.
- `next start` warns about `output: standalone`; production uses `node .next/standalone/server.js`.


## M3 — Invoice intelligence (in progress, 2026-12-18)

Owner rule: free models and free/open-source software only. No paid software or integrations.

Done (typechecked, existing 105 tests pass; new M3 code has NO tests yet):
- Migration 0002: vendor_templates, document processing columns, ai_usage_events.neurons, ai_settings.daily_neuron_limit.
- `src/lib/storage.ts`: private local-disk store (default) or S3-compatible store; keys built from ids only.
- `src/lib/files.ts`: type sniffed from bytes (PDF/PNG/JPEG/WebP), 15 MB / 30-page limits, SHA-256, ClamAV INSTREAM hook (fails closed).
- `src/server/extraction/read.ts`: PDF text (unpdf), page render (@napi-rs/canvas), local OCR (tesseract.js + bundled eng data, no download).
- `src/server/extraction/rules.ts`: stage-1/2 rule parser (vendor/alias/template matching, labeled invoice number, dates incl. ambiguous dd/mm, totals/subtotal/tax with consistency check, currency without guessing "$"/"¥", flags), stage merging, AI output grounding.
- `src/server/extraction/ai.ts`: Cloudflare Workers AI (free allocation) + self-hosted Ollama providers, neuron accounting, budget guard with advisory lock, retries, schema validation.
- `src/server/extraction/pipeline.ts`: claim → cache (org, sha256, pipeline version) → text → OCR → AI light → AI advanced → persist; template anchors learning.
- `src/server/domain/documents.ts`: upload (dedupe per org), reject/reopen, create draft invoice from document (corrections + template learning), attach to existing invoice.
- `insertInvoiceTx` extracted from createInvoice (manual createInvoice now refuses documentId).

Next:
1. Unit tests for rules.ts (synthetic invoice texts) and files.ts; integration tests for upload/dedupe/cross-org isolation, pipeline with fake AI provider (escalation, invalid output, budget block), create-from-document.
2. Actions + pages: /documents inbox + upload, /documents/[id] review (PNG preview route, original download route), /ai-usage dashboard + settings; nav item; remove ai-usage from PENDING.
3. next.config: serverExternalPackages for unpdf, tesseract.js, @napi-rs/canvas; server action body limit for uploads.
4. Update docs (AI_STRATEGY: remove paid provider mention), E2E upload flow, apply migration to dev DB.
