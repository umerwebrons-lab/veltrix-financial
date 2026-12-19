# Security

## Implemented (M1)
| Control | Where |
|---|---|
| Invitation-only accounts (no sign-up route); owner bootstrap via CLI | `lib/auth/service.ts`, `scripts/bootstrap.ts` |
| Passwords: scrypt (N=2^15, r=8), 12+ chars / 3 classes, timing-equalized unknown users | `lib/security/crypto.ts` |
| Lockout: 5 failures → 15 min; DB-backed rate limits on login, MFA, invite | `service.ts`, `lib/security/rate-limit.ts` |
| MFA: RFC 6238 TOTP (verified against the RFC vectors), required by default per org, secret AES-256-GCM encrypted, 10 single-use hashed recovery codes | `lib/security/totp.ts` |
| Sessions: 256-bit random token, only SHA-256 stored, httpOnly + SameSite=Lax + `__Host-` + Secure in prod, 12h absolute / 2h idle, rotated after MFA, revoked on logout/password change, invalid immediately on suspension | `service.ts`, `session.ts` |
| Passwords: changing needs the current one (10 tries per 15 min). Reset links: 256-bit, only SHA-256 stored, 1 hour, single use, 3 per address per 15 min; same answer and timing whether or not the account exists; links use `APP_URL`, never the request's host. Either way every session, remembered device and other reset link ends, and two-step verification is still asked for | `service.ts`, `(auth)/actions.ts`, `scripts/reset-link.ts` |
| Server-side RBAC on every action/page (8 roles) | `lib/rbac.ts`, `lib/auth/guard.ts` |
| CSP with a nonce per request (no inline scripts; style *attributes* are allowed for chart sizes), security headers, HSTS (prod), no-store | `src/proxy.ts` |
| Every action, page and route has a permission check; a new one without it fails the tests | `src/tests/access.test.ts` |
| Audit log page (`audit:read`), limited to the own organization | `src/app/(app)/audit` |
| Exports need `report:export` and the report's own permission, 60 an hour, audited; cells that look like formulas are neutralized in CSV | `src/server/reports/exports.ts` |
| CSRF: Next server actions verify Origin; cookies SameSite=Lax | framework |
| Append-only audit log (DB trigger) incl. auth events | `migrations/0001` |
| Tenant isolation in queries; cross-org allocations blocked by trigger | services, `0001` |

**Decision (2026-12-18):** auth is implemented on `node:crypto` rather than `better-auth`. The inherited codebase never wired better-auth, and its fixed table shapes conflicted with our schema. Our module is small, fully covered by integration tests, and follows OWASP ASVS L2 guidance for passwords, sessions and MFA.

## Roles
owner, shown as **Super admin** (everything) · finance_admin, shown as **Admin** (all but org settings/AI budgets) · supervisor (read everything incl. audit log; approve, verify, decide renewals, edit subscriptions and domains; no invoice entry, payments or team) · finance_operator (records; cannot verify or approve) · approver (approve/verify/decide) · department_manager (read + renewal decisions) · auditor (read + export + audit log) · viewer (dashboard, vendors, subscriptions, renewals).

"View as" on the dashboard only hides sections for a super admin. It never grants anything and changes no permission.

## Remembered devices
Ticking "Remember this device for 30 days" after a correct code skips the **code**, never the password, on that browser.
- Random 256-bit token in an httpOnly cookie; only its SHA-256 is stored (`trusted_devices`). Bound to one user.
- 30 days from the code, not extended by use. Can't replace setting up two-step verification.
- Ends early on password change, suspension, or removal under Your account. Remembering, using and removing are audited.

## Uploads (M3)
- Uploads (M3): type decided from file bytes (PDF/PNG/JPEG/WebP only), 15 MB, 30 PDF pages, 50 MP images (checked from the header before decoding), 100 uploads/hour per user.
- Optional ClamAV scan (`CLAMAV_HOST`). If it's configured but unreachable, uploads are refused. Without it, documents are marked `skipped`.
- Files live in private storage under id-only keys (never the filename), outside the web root. They're served only through `/api/documents/[id]/file|preview`, which check session, permission and organization on every request. No signed or public URLs exist.
- Originals are always sent as downloads with `nosniff`. Previews of PDFs are rendered to PNG on the server (max 2600 px a side), so uploaded PDFs never run in the browser.
- Document text is untrusted: it's passed to AI as data, output must match a strict schema, and values are checked against the document.

## Open before going live
- Restore drill on the server itself. The scripts passed on a local PostgreSQL 17 (2026-12-19), not yet inside Docker.
- First start of the Docker stack, TLS certificate, server hardening: see DEPLOYMENT.md.
- `npm audit --omit=dev` (2026-12-19): 4 moderate findings, all in `drizzle-kit`'s bundled esbuild development server, which is never started. The suggested fix would downgrade drizzle-kit, so it isn't applied.

## Rules
Never commit secrets · synthetic data only in tests · no automatic external payments · AI output must validate against a schema · invoice contents are untrusted · destructive migrations and deployments need explicit owner approval.
