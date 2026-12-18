# Security

## Implemented (M1)
| Control | Where |
|---|---|
| Invitation-only accounts (no sign-up route); owner bootstrap via CLI | `lib/auth/service.ts`, `scripts/bootstrap.ts` |
| Passwords: scrypt (N=2^15, r=8), 12+ chars / 3 classes, timing-equalized unknown users | `lib/security/crypto.ts` |
| Lockout: 5 failures → 15 min; DB-backed rate limits on login, MFA, invite | `service.ts`, `lib/security/rate-limit.ts` |
| MFA: RFC 6238 TOTP (verified against the RFC vectors), required by default per org, secret AES-256-GCM encrypted, 10 single-use hashed recovery codes | `lib/security/totp.ts` |
| Sessions: 256-bit random token, only SHA-256 stored, httpOnly + SameSite=Lax + `__Host-` + Secure in prod, 12h absolute / 2h idle, rotated after MFA, revoked on logout/password change, invalid immediately on suspension | `service.ts`, `session.ts` |
| Server-side RBAC on every action/page (7 roles) | `lib/rbac.ts`, `lib/auth/guard.ts` |
| Security headers + CSP, HSTS (prod), no-store | `src/proxy.ts` |
| CSRF: Next server actions verify Origin; cookies SameSite=Lax | framework |
| Append-only audit log (DB trigger) incl. auth events | `migrations/0001` |
| Tenant isolation in queries; cross-org allocations blocked by trigger | services, `0001` |

**Decision (2026-12-18):** auth is implemented on `node:crypto` rather than `better-auth`. The inherited codebase never wired better-auth, and its fixed table shapes conflicted with our schema. Our module is small, fully covered by integration tests, and follows OWASP ASVS L2 guidance for passwords, sessions and MFA.

## Roles
owner (everything) · finance_admin (all but org settings/AI budgets) · finance_operator (records; cannot verify or approve) · approver (approve/verify/decide) · department_manager (read + renewal decisions) · auditor (read + export + audit log) · viewer (dashboard, vendors, subscriptions, renewals).

## Planned
- Uploads (M3): type decided from file bytes (PDF/PNG/JPEG/WebP only), 15 MB, 30 PDF pages, 50 MP images (checked from the header before decoding), 100 uploads/hour per user.
- Optional ClamAV scan (`CLAMAV_HOST`). If it's configured but unreachable, uploads are refused. Without it, documents are marked `skipped`.
- Files live in private storage under id-only keys (never the filename), outside the web root. They're served only through `/api/documents/[id]/file|preview`, which check session, permission and organization on every request. No signed or public URLs exist.
- Originals are always sent as downloads with `nosniff`. Previews of PDFs are rendered to PNG on the server (max 2600 px a side), so uploaded PDFs never run in the browser.
- Document text is untrusted: it's passed to AI as data, output must match a strict schema, and values are checked against the document.
- M6: CSP nonces (drop `unsafe-inline`), dependency audit, authz test matrix for every action, backup/restore drill, VPS hardening runbook (SSH keys only, ufw, unattended-upgrades, fail2ban, Postgres on private network only).

## Rules
Never commit secrets · synthetic data only in tests · no automatic external payments · AI output must validate against a schema · invoice contents are untrusted · destructive migrations and deployments need explicit owner approval.
