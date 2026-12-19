# Architecture

```
Browser ──HTTPS──> Caddy (TLS, headers) ──> Next.js app (RSC + server actions) ──> Postgres (private network)
                                                  │                                   ▲
                                                  └── enqueue ──> pg-boss ──> worker ─┘  (renewals, reminders, extraction, email)
                                                                     │
                                           private file storage (disk volume or S3) · AI providers (optional)
```

- **One app, one worker image**, same codebase. The worker runs `src/workers/index.ts` (pg-boss on the same Postgres; no Redis).
- **Request path**: `src/proxy.ts` sets security headers and redirects requests with no session cookie (an optimistic check only) → page/action → `requirePageSession`/`authorize` (real session, MFA, RBAC) → domain service in `src/server/*` → Drizzle.
- **Domain services** hold all financial logic and take the session explicitly, so they're testable without Next (integration tests call them against PGlite).
- **Tenancy**: row-level `organization_id` on every tenant table, enforced in services; cross-tenant FKs are blocked by DB triggers where money moves (allocations).
- **Dev DB**: `scripts/dev-db.ts` (PGlite, embedded Postgres over TCP). Tests use in-process PGlite with the real migrations. Prod uses Postgres 17 in Docker, not publicly exposed.
- **Config**: environment only (`.env.example`). Secrets never in the image or repo.
