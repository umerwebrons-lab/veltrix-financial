<img src="public/brand/logo.png" alt="Veltrix" width="228">

# Veltrix Financial Operations

Subscription, invoice, payment and renewal management for finance teams. Invitation-only, MFA-enforced, multi-tenant.

See `CLAUDE.md` for local setup and `docs/` for architecture, financial rules and security.

```bash
npm install --legacy-peer-deps
cp .env.example .env.local   # then set APP_ENCRYPTION_KEY
npm run dev:db               # terminal 1
npm run db:migrate && npm run bootstrap -- --org "Demo" --slug demo --email you@example.com
npm run dev                  # terminal 2, open the printed invite link
npm run worker               # terminal 3, renewal reminders and other background jobs
```
